#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_READ, REG_BINARY, REG_SZ,
    };

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const APPROVED_SUBKEY: &str =
        "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
    const VALUE_NAME: &str = "Kordon";

    const APPROVED_ENABLED: [u8; 12] = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const APPROVED_DISABLED: [u8; 12] = [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    fn write_run_command() -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let cmd = format!("\"{}\" --minimized", exe.display());
        let wide = to_wide(&cmd);
        let subkey = to_wide(RUN_SUBKEY);
        let name = to_wide(VALUE_NAME);
        let mut hkey: HKEY = std::ptr::null_mut();
        unsafe {
            if RegCreateKeyW(HKEY_CURRENT_USER, subkey.as_ptr(), &mut hkey) != ERROR_SUCCESS {
                return Err("Failed to open registry key.".into());
            }
            let st = RegSetValueExW(
                hkey,
                name.as_ptr(),
                0,
                REG_SZ,
                wide.as_ptr() as *const u8,
                (wide.len() * 2) as u32,
            );
            RegCloseKey(hkey);
            if st == ERROR_SUCCESS {
                Ok(())
            } else {
                Err("Failed to write startup command.".into())
            }
        }
    }

    fn read_approved_byte() -> Option<u8> {
        let subkey = to_wide(APPROVED_SUBKEY);
        let name = to_wide(VALUE_NAME);
        let mut hkey: HKEY = std::ptr::null_mut();
        let mut buf = [0u8; 16];
        let mut len = buf.len() as u32;
        unsafe {
            if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey)
                != ERROR_SUCCESS
            {
                return None;
            }
            let st = RegQueryValueExW(
                hkey,
                name.as_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                buf.as_mut_ptr(),
                &mut len,
            );
            RegCloseKey(hkey);
            if st == ERROR_SUCCESS && len >= 1 {
                Some(buf[0])
            } else {
                None
            }
        }
    }

    fn write_approved(enabled: bool) -> Result<(), String> {
        let subkey = to_wide(APPROVED_SUBKEY);
        let name = to_wide(VALUE_NAME);
        let mut hkey: HKEY = std::ptr::null_mut();
        let bytes = if enabled { &APPROVED_ENABLED } else { &APPROVED_DISABLED };
        unsafe {
            if RegCreateKeyW(HKEY_CURRENT_USER, subkey.as_ptr(), &mut hkey) != ERROR_SUCCESS {
                return Err("Failed to open StartupApproved key.".into());
            }
            let st = RegSetValueExW(
                hkey,
                name.as_ptr(),
                0,
                REG_BINARY,
                bytes.as_ptr(),
                bytes.len() as u32,
            );
            RegCloseKey(hkey);
            if st == ERROR_SUCCESS {
                Ok(())
            } else {
                Err("Failed to save startup state.".into())
            }
        }
    }

    fn has_run_entry() -> bool {
        let subkey = to_wide(RUN_SUBKEY);
        let name = to_wide(VALUE_NAME);
        let mut hkey: HKEY = std::ptr::null_mut();
        unsafe {
            if RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey)
                != ERROR_SUCCESS
            {
                return false;
            }
            let st = RegQueryValueExW(
                hkey,
                name.as_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            RegCloseKey(hkey);
            st == ERROR_SUCCESS
        }
    }

    /// Ensures Kordon is always listed in Windows Task Manager -> Startup Apps.
    /// Existing users keep their chosen state; new installs default to disabled (0x03).
    pub fn ensure_registered() {
        let had_entry = has_run_entry();
        let _ = write_run_command();
        if !had_entry && read_approved_byte().is_none() {
            let _ = write_approved(false);
        }
    }

    pub fn is_enabled() -> bool {
        if !has_run_entry() {
            return false;
        }
        match read_approved_byte() {
            Some(b) => b == 2 || b == 6,
            None => true,
        }
    }

    pub fn set_enabled(enabled: bool) -> Result<(), String> {
        write_run_command()?;
        write_approved(enabled)
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    pub fn ensure_registered() {}
    pub fn is_enabled() -> bool {
        false
    }
    pub fn set_enabled(_enabled: bool) -> Result<(), String> {
        Ok(())
    }
}

pub fn ensure_registered_in_startup() {
    imp::ensure_registered();
}

#[tauri::command]
pub fn get_autostart_enabled() -> bool {
    imp::is_enabled()
}

#[tauri::command]
pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
    imp::set_enabled(enabled)
}
