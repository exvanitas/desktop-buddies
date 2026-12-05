; Hooks into Tauri's own NSIS template (bundle.windows.nsis.installerHooks), so the template itself is
; never copied or changed. installer.py names this file for its build only.
;
; Uninstalling never touches the buddies in %APPDATA%:
; - Installed apps, and winget, run UninstallString, which gets /P: Tauri's uninstaller then skips its
;   confirm page, and with it the "Delete the application data" box. Windows Settings asks first.
;   QuietUninstallString is /S, for scripts and winget's silent uninstall.
; - Run by hand from the program folder, the uninstaller still shows the box, and the hook below sets
;   it back to unticked before anything is removed, so it removes the app and never the data. Its words
;   (English.nsh) say so: "Your buddies and settings are kept either way".
; Tauri's template sets $DeleteAppDataCheckboxState on its confirm page. If a Tauri update renames it,
; makensis stops the build here rather than build an uninstaller that deletes the buddies.

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\" /P"
  WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
!macroend
