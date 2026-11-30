!macro NSIS_HOOK_POSTINSTALL
  ; Ensure Start Menu shortcut points to the updated exe and carries the latest icon
  CreateShortCut "$SMPROGRAMS\Kordon.lnk" "$INSTDIR\kordon.exe" "" "$INSTDIR\kordon.exe" 0
  ; Flush Windows Explorer icon cache and Windows Search index even on /S quiet auto-updates
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
