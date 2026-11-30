use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Condvar, Mutex,
};
use std::thread::JoinHandle;
use tauri::ipc::{Channel, Response};
use tauri::State;

pub struct AudioCaptureControl {
    running: AtomicBool,
    paused: Mutex<bool>,
    wake: Condvar,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl AudioCaptureControl {
    fn new() -> Self {
        Self {
            running: AtomicBool::new(true),
            paused: Mutex::new(true),
            wake: Condvar::new(),
            thread: Mutex::new(None),
        }
    }

    fn set_paused(&self, paused: bool) {
        if let Ok(mut g) = self.paused.lock() {
            *g = paused;
            self.wake.notify_all();
        }
    }

    fn stop_and_join(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.set_paused(false);
        if let Ok(mut guard) = self.thread.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

pub type SharedAudioCapture = Arc<Mutex<Option<Arc<AudioCaptureControl>>>>;

pub fn create_shared_audio_capture() -> SharedAudioCapture {
    Arc::new(Mutex::new(None))
}

#[cfg(target_os = "windows")]
struct ComGuard(bool);

#[cfg(target_os = "windows")]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            wasapi::deinitialize();
        }
    }
}

#[cfg(target_os = "windows")]
fn open_loopback_client(source_pid: Option<u32>) -> Option<wasapi::AudioClient> {
    use wasapi::{AudioClient, DeviceEnumerator, Direction};

    if let Some(pid) = source_pid.filter(|&p| p > 0) {
        if let Ok(client) = AudioClient::new_application_loopback_client(pid, true) {
            return Some(client);
        }
    } else {
        let webview_pid = crate::webview_setup::WEBVIEW_BROWSER_PID.load(Ordering::Relaxed);
        let exclude_pid = if webview_pid > 0 {
            webview_pid
        } else {
            std::process::id()
        };
        if let Ok(client) = AudioClient::new_application_loopback_client(exclude_pid, false) {
            // Exclude WebView2 browser tree (Audio Service) so friend voices never echo back
            return Some(client);
        }
    }
    DeviceEnumerator::new()
        .and_then(|enumerator| enumerator.get_default_device(Direction::Render))
        .and_then(|dev| dev.get_iaudioclient())
        .ok()
}

#[cfg(target_os = "windows")]
fn drain_capture_packets(
    capture_client: &wasapi::AudioCaptureClient,
    deque: &mut std::collections::VecDeque<u8>,
) -> bool {
    loop {
        match capture_client.get_next_packet_size() {
            Ok(Some(0)) | Ok(None) => return true,
            Ok(Some(_)) => {
                if capture_client.read_from_device_to_deque(deque).is_err() {
                    return false;
                }
            }
            Err(_) => return false,
        }
    }
}

#[cfg(target_os = "windows")]
fn run_wasapi_loop(
    source_pid: Option<u32>,
    control: Arc<AudioCaptureControl>,
    on_audio: Channel<Response>,
) {
    use std::collections::VecDeque;
    use wasapi::{initialize_mta, DeviceEnumerator, Direction, SampleType, StreamMode, WaveFormat};

    let com_ok = initialize_mta().is_ok();
    let _com_guard = ComGuard(com_ok);

    let desired_format = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
    let make_mode = || StreamMode::EventsShared {
        autoconvert: true,
        buffer_duration_hns: 200_000,
    };

    let mut audio_client = match open_loopback_client(source_pid) {
        Some(client) => client,
        None => return,
    };

    if audio_client
        .initialize_client(&desired_format, Direction::Capture, make_mode(), None)
        .is_err()
    {
        // Fallback to default render loopback if process loopback init is unsupported
        audio_client = match DeviceEnumerator::new()
            .and_then(|enumerator| enumerator.get_default_device(Direction::Render))
            .and_then(|dev| dev.get_iaudioclient())
            .ok()
        {
            Some(client) => client,
            None => return,
        };
        if audio_client
            .initialize_client(&desired_format, Direction::Capture, make_mode(), None)
            .is_err()
        {
            return;
        }
    }

    let h_event = match audio_client.set_get_eventhandle() {
        Ok(ev) => ev,
        Err(_) => return,
    };
    let capture_client = match audio_client.get_audiocaptureclient() {
        Ok(cap) => cap,
        Err(_) => return,
    };

    let blockalign = desired_format.get_blockalign() as usize;
    let chunk_bytes = 960 * blockalign; // 20ms @ 48kHz stereo f32 = 7680 bytes
    let mut deque: VecDeque<u8> = VecDeque::with_capacity(chunk_bytes * 4);
    let mut stream_started = false;

    while control.running.load(Ordering::Relaxed) {
        let is_paused = control.paused.lock().map(|g| *g).unwrap_or(false);
        if is_paused {
            if stream_started {
                let _ = audio_client.stop_stream();
                stream_started = false;
            }
            deque.clear();
            let guard = match control.paused.lock() {
                Ok(g) => g,
                Err(_) => break,
            };
            drop(
                control
                    .wake
                    .wait_while(guard, |paused| *paused && control.running.load(Ordering::Relaxed)),
            );
            continue;
        }

        if !stream_started {
            let _ = drain_capture_packets(&capture_client, &mut deque);
            deque.clear();
            if audio_client.start_stream().is_err() {
                break;
            }
            stream_started = true;
        }

        let _ = h_event.wait_for_event(50);
        if !control.running.load(Ordering::Relaxed) {
            break;
        }

        if !drain_capture_packets(&capture_client, &mut deque) {
            break;
        }

        while deque.len() >= chunk_bytes {
            let packet: Vec<u8> = deque.drain(..chunk_bytes).collect();
            if on_audio.send(Response::new(packet)).is_err() {
                control.running.store(false, Ordering::Relaxed);
                break;
            }
        }
    }

    if stream_started {
        let _ = audio_client.stop_stream();
    }
}

#[cfg(not(target_os = "windows"))]
fn run_wasapi_loop(
    _source_pid: Option<u32>,
    _control: Arc<AudioCaptureControl>,
    _on_audio: Channel<Response>,
) {
}

#[tauri::command]
pub fn start_native_audio_capture(
    source_pid: Option<u32>,
    on_audio: Channel<Response>,
    state: State<'_, SharedAudioCapture>,
) -> Result<(), String> {
    stop_audio_capture_inner(&state);

    let control = Arc::new(AudioCaptureControl::new());
    let thread_ctrl = control.clone();
    let handle = std::thread::spawn(move || {
        run_wasapi_loop(source_pid, thread_ctrl, on_audio);
    });

    if let Ok(mut guard) = control.thread.lock() {
        *guard = Some(handle);
    }
    if let Ok(mut guard) = state.lock() {
        *guard = Some(control);
    }

    Ok(())
}

#[tauri::command]
pub fn set_audio_capture_paused(paused: bool, state: State<'_, SharedAudioCapture>) {
    if let Ok(guard) = state.lock() {
        if let Some(ctrl) = guard.as_ref() {
            ctrl.set_paused(paused);
        }
    }
}

pub fn stop_audio_capture_inner(state: &SharedAudioCapture) {
    let prev = state.lock().ok().and_then(|mut g| g.take());
    if let Some(ctrl) = prev {
        ctrl.stop_and_join();
    }
}

#[tauri::command]
pub fn stop_native_audio_capture(state: State<'_, SharedAudioCapture>) {
    stop_audio_capture_inner(&state);
}
