#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "windows")]
    kordon_lib::webview_setup::init_webview2_launch_args();
    kordon_lib::run()
}
