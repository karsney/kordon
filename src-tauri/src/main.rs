#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "windows")]
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-background-networking --disable-component-update --disable-domain-reliability --renderer-process-limit=1 --disk-cache-size=10485760 --disable-features=msEdgeSidebarV2,Translate,OptimizationHints",
        );
    }
    kordon_lib::run()
}
