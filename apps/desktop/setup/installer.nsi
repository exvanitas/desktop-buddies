; Desktop Buddies' own NSIS script. Tauri's bundler renders it (bundle.windows.nsis.template, which
; apps/desktop/scripts/installer.py sets for its build only) with the values it has always given its
; own: the exe, the resources, the file associations, the deep links and the WebView2 step.
;
; It's tauri-bundler 2.10.4's src/bundle/windows/nsis/installer.nsi (MIT or Apache-2.0), cut down,
; SHA-256 d00089d3b1a2c4a30d7b6e098079100cb8f25e980f84d4515aca4597b95e967d. installer.py stops the
; build if the Tauri CLI that runs carries any other template: diff the new one against this file,
; take over what matters, then pin its SHA-256 here and in installer.py.
;
; What it does, and what it never does:
; - It installs with /S (nothing on screen) or /P (its progress, and no questions) only. Without
;   either it exits with 20 before anything else: there's no wizard to show.
; - It installs in place, over whatever version is there, the same, older or newer. It never reads or
;   runs a registered uninstaller, and it never touches Start with Windows (the Run value).
; - One install or uninstall at a time, for this user: another exits with 21 at once.
; - It alone decides whether Desktop Buddies is running from its folder, and closes it. With /NOCLOSE
;   it exits with 22 instead, before it changes anything, so whoever ran it can ask first.
; - Each step it needs is checked, and a failed one is never 0: the app not closed 23, a file 24, the
;   uninstaller 25, the registry 26, WebView2 27.
; - Its uninstaller has no "delete app data" box and nothing that deletes the buddies, in %APPDATA% or
;   %LOCALAPPDATA%: it removes the program folder, the shortcuts, its registry entries and the Run
;   value. An install writes it over the old uninstaller, the one with the box.
; - It says what it did in setup-report.txt in its %TEMP%, if that file is there already (the setup
;   window makes it): the folder as it starts, then the version, the folder and whether it opened the
;   app, once it's done.
Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2

!if "{{compression}}" == "none"
  SetCompress off
!else
  SetCompressor /SOLID "{{compression}}"
!endif

; Keep above !include to stay ahead of any plugin command
{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{/if}}

!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include "utils.nsh"
!include "FileAssociation.nsh"
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!include "Win\RestartManager.nsh"

!define WEBVIEW2APPGUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

!define MANUFACTURER "{{manufacturer}}"
!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define VERSIONWITHBUILD "{{version_with_build}}"
!define HOMEPAGE "{{homepage}}"
!define INSTALLMODE "{{install_mode}}"
!define INSTALLERICON "{{installer_icon}}"
!define UNINSTALLERICON "{{uninstaller_icon}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define BUNDLEID "{{bundle_id}}"
!define COPYRIGHT "{{copyright}}"
!define OUTFILE "{{out_file}}"
!define ARCH "{{arch}}"
!define ADDITIONALPLUGINSPATH "{{additional_plugins_path}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCTNAME}"
!define MANUKEY "Software\${MANUFACTURER}"
!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define UNINSTALLERSIGNCOMMAND "{{uninstaller_sign_cmd}}"
!define ESTIMATEDSIZE "{{estimated_size}}"
!define STARTMENUFOLDER "{{start_menu_folder}}"
!define REPORT "$TEMP\setup-report.txt"

; What this script was cut down for. Anything else stops the build rather than build something else.
!if "${INSTALLMODE}" != "currentUser"
  !error "this script installs for the current user only (installMode currentUser)"
!endif
!if "${STARTMENUFOLDER}" != ""
  !error "this script makes its Start menu entry at the top of the user's Programs, with no folder"
!endif
!if "${MINIMUMWEBVIEW2VERSION}" != ""
  !error "this script has no minimum WebView2 version step"
!endif

; Exit codes of its own, beside NSIS's 0 (done), 1 (cancelled) and 2 (stopped). The setup window
; (apps/desktop/setup/src/outcome.rs) knows each by its number.
!define EXIT_NEEDS_QUIET 20
!define EXIT_BUSY 21
!define EXIT_APP_OPEN 22
!define EXIT_NOT_CLOSED 23
!define EXIT_FILES 24
!define EXIT_UNINSTALLER 25
!define EXIT_REGISTRY 26
!define EXIT_WEBVIEW2 27

Var PassiveMode
Var NoCloseMode

Name "${PRODUCTNAME}"
BrandingText "${COPYRIGHT}"
OutFile "${OUTFILE}"

; Not the folder it installs to: .onInit sets that. NSIS puts the product's name after a folder picked
; with /D= only if this ends with it.
!define PLACEHOLDER_INSTALL_DIR "placeholder\${PRODUCTNAME}"
InstallDir "${PLACEHOLDER_INSTALL_DIR}"

VIProductVersion "${VERSIONWITHBUILD}"
VIAddVersionKey "ProductName" "${PRODUCTNAME}"
VIAddVersionKey "FileDescription" "${PRODUCTNAME}"
VIAddVersionKey "LegalCopyright" "${COPYRIGHT}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

# additional plugins
!addplugindir "${ADDITIONALPLUGINSPATH}"

; Uninstaller signing command
!if "${UNINSTALLERSIGNCOMMAND}" != ""
  !uninstfinalize '${UNINSTALLERSIGNCOMMAND}'
!endif

RequestExecutionLevel user

!if "${INSTALLERICON}" != ""
  !define MUI_ICON "${INSTALLERICON}"
!endif
!if "${UNINSTALLERICON}" != ""
  !define MUI_UNICON "${UNINSTALLERICON}"
!endif

; The installer's one page: its progress, shown with /P.
!insertmacro MUI_PAGE_INSTFILES

; The uninstaller's: run by hand, a confirm page with no box on it, then its progress. Installed apps
; runs it with /P, past the confirm page, since Windows asks first.
!define MUI_PAGE_CUSTOMFUNCTION_PRE un.SkipIfPassive
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Desktop Buddies will be removed from the folder below. Your buddies and settings stay: they're kept in another folder."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; Ends the run with one of the codes above. Said in a box only to someone running the uninstaller by
; hand: /S and /P never wait on a box.
!macro Fail code words
  !if "${words}" != ""
    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode <> 1
      MessageBox MB_ICONSTOP|MB_OK "${words}"
    ${EndIf}
  !endif
  SetErrorLevel ${code}
  Quit
!macroend

; One install or uninstall at a time for this user (its logon session): a named mutex, held until the
; process ends. One that's there already, or that someone else's process made, is another run's.
!macro TakeLock
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\${BUNDLEID}.setup") p .r0 ?e'
  Pop $1
  ${If} $1 = 183 ; ERROR_ALREADY_EXISTS
  ${OrIf} $1 = 5 ; ERROR_ACCESS_DENIED
    !insertmacro Fail ${EXIT_BUSY} "Another Desktop Buddies setup is running. Let it finish, then try again."
  ${EndIf}
!macroend

!define /ifndef ERROR_MORE_DATA 234

; Whether Desktop Buddies is running from $INSTDIR, as Restart Manager finds it, and if it is: with
; /NOCLOSE, exit with 22, having changed nothing; run by hand (the uninstaller only), ask; otherwise
; close it, and exit with 23 if it won't. From tauri-bundler's CheckIfAppIsRunning (utils.nsh).
!macro CloseApp
  !define UniqueID ${__LINE__}
  !insertmacro RestartManager_StartSession $R0
  ${If} $R0 != ""
    !insertmacro RestartManager_RegisterFile $R0 "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} $0 = 0
      System::Call 'RSTRTMGR::RmGetList(p R0, *i .r1, *i .r2, p 0, *i .r3) i .r0'
      ; ERROR_SUCCESS means no running processes, ERROR_MORE_DATA means there're some
      ${If} $0 = ${ERROR_MORE_DATA}
        ${If} $NoCloseMode = 1
          !insertmacro RestartManager_EndSession $R0
          !insertmacro Fail ${EXIT_APP_OPEN} ""
        ${EndIf}
        ${IfNot} ${Silent}
        ${AndIf} $PassiveMode <> 1
          MessageBox MB_OKCANCEL|MB_ICONQUESTION "Desktop Buddies is open. Close it and go on?" IDOK close_${UniqueID}
          !insertmacro RestartManager_EndSession $R0
          !insertmacro Fail 1 ""
        ${EndIf}
        close_${UniqueID}:
        System::Call 'RSTRTMGR::RmShutdown(p R0, i ${RmForceShutdown}, p 0) i .r0'
        ${If} $0 <> 0
          !insertmacro RestartManager_EndSession $R0
          !insertmacro Fail ${EXIT_NOT_CLOSED} "Desktop Buddies couldn't be closed. Quit it from the tray, then try again."
        ${EndIf}
      ${EndIf}
    ${EndIf}
    !insertmacro RestartManager_EndSession $R0
  ${EndIf}
  !undef UniqueID
!macroend

; What it did, for the setup window: written only into a report it made beforehand.
!macro Report done
  ${If} ${FileExists} "${REPORT}"
    ClearErrors
    FileOpen $R8 "${REPORT}" w
    ${IfNot} ${Errors}
      FileWriteUTF16LE /BOM $R8 "dir=$INSTDIR$\r$\n"
      !if "${done}" == "done"
        FileWriteUTF16LE $R8 "version=${VERSION}$\r$\nlaunched=$R9$\r$\ndone=1$\r$\n"
      !endif
      FileClose $R8
    ${EndIf}
  ${EndIf}
!macroend

; A value the install wrote, read back: it must be there, and be what was written.
!macro Written key name want
  ClearErrors
  ReadRegStr $R7 SHCTX "${key}" "${name}"
  ${If} ${Errors}
  ${OrIf} $R7 S!= "${want}"
    !insertmacro Fail ${EXIT_REGISTRY} ""
  ${EndIf}
!macroend

; A value or key the uninstall removed: it must be gone.
!macro Removed root key name
  ClearErrors
  ReadRegStr $R7 ${root} "${key}" "${name}"
  ${IfNot} ${Errors}
    !insertmacro Fail ${EXIT_REGISTRY} "Desktop Buddies' entries in the registry couldn't all be removed."
  ${EndIf}
!macroend

Function .onInit
  ${GetOptions} $CMDLINE "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $CMDLINE "/NOCLOSE" $NoCloseMode
  ${IfNot} ${Errors}
    StrCpy $NoCloseMode 1
  ${EndIf}

  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
    !insertmacro Fail ${EXIT_NEEDS_QUIET} ""
  ${EndIf}

  !insertmacro TakeLock
  !insertmacro SetContext

  ${If} $INSTDIR == "${PLACEHOLDER_INSTALL_DIR}"
    StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
    Call RestorePreviousInstallLocation
  ${EndIf}

  ; With /NOCLOSE, an open app stops it here, before even WebView2.
  ${If} $NoCloseMode = 1
    !insertmacro CloseApp
  ${EndIf}
FunctionEnd

Section WebView2
  ; Check if Webview2 is already installed and skip this section
  ${If} ${RunningX64}
    ReadRegStr $4 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${Else}
    ReadRegStr $4 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${EndIf}
  ${If} $4 == ""
    ReadRegStr $4 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${EndIf}

  ${If} $4 == ""
    !if "${INSTALLWEBVIEW2MODE}" == "downloadBootstrapper"
      Delete "$TEMP\MicrosoftEdgeWebview2Setup.exe"
      DetailPrint "Downloading WebView2..."
      NSISdl::download "https://go.microsoft.com/fwlink/p/?LinkId=2124703" "$TEMP\MicrosoftEdgeWebview2Setup.exe"
      Pop $0
      ${If} $0 != "success"
        DetailPrint "WebView2 couldn't be downloaded: $0"
        !insertmacro Fail ${EXIT_WEBVIEW2} ""
      ${EndIf}
      StrCpy $6 "$TEMP\MicrosoftEdgeWebview2Setup.exe"
      Goto install_webview2
    !endif

    !if "${INSTALLWEBVIEW2MODE}" == "embedBootstrapper"
      Delete "$TEMP\MicrosoftEdgeWebview2Setup.exe"
      File "/oname=$TEMP\MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW2BOOTSTRAPPERPATH}"
      StrCpy $6 "$TEMP\MicrosoftEdgeWebview2Setup.exe"
      Goto install_webview2
    !endif

    !if "${INSTALLWEBVIEW2MODE}" == "offlineInstaller"
      Delete "$TEMP\MicrosoftEdgeWebView2RuntimeInstaller.exe"
      File "/oname=$TEMP\MicrosoftEdgeWebView2RuntimeInstaller.exe" "${WEBVIEW2INSTALLERPATH}"
      StrCpy $6 "$TEMP\MicrosoftEdgeWebView2RuntimeInstaller.exe"
      Goto install_webview2
    !endif

    Goto webview2_done

    install_webview2:
      DetailPrint "Installing WebView2..."
      ; $6 holds the path to the webview2 installer
      ExecWait '"$6" ${WEBVIEW2INSTALLERARGS} /install' $1
      ${If} $1 <> 0
        DetailPrint "WebView2's installer stopped with code $1"
        !insertmacro Fail ${EXIT_WEBVIEW2} ""
      ${EndIf}
    webview2_done:
  ${EndIf}
SectionEnd

Section Install
  SetOutPath $INSTDIR
  !insertmacro Report "start"

  !insertmacro CloseApp

  ; Each file is written, or the install stops: "try" skips a file it can't write, with no box to
  ; wait on, and says so in the error flag.
  SetOverwrite try
  ClearErrors

  ; Copy main executable
  File "${MAINBINARYSRCPATH}"

  ; Copy resources
  {{#each resources_dirs}}
    CreateDirectory "$INSTDIR\\{{this}}"
  {{/each}}
  {{#each resources}}
    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"
  {{/each}}

  ; Copy external binaries
  {{#each binaries}}
    File /a "/oname={{this}}" "{{no-escape @key}}"
  {{/each}}

  ${If} ${Errors}
    !insertmacro Fail ${EXIT_FILES} ""
  ${EndIf}
  SetOverwrite on

  ; Create file associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
       !insertmacro APP_ASSOCIATE "{{ext}}" "{{or association.name ext}}" "{{association-description association.description ext}}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0" "Open with ${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
    {{/each}}
  {{/each}}

  ; Register deep links
  {{#each deep_link_protocols as |protocol| ~}}
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "URL Protocol" ""
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "" "URL:${BUNDLEID} protocol"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  {{/each}}

  ; The uninstaller, over any there was: an older one, with its box, goes.
  ClearErrors
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ${If} ${Errors}
    !insertmacro Fail ${EXIT_UNINSTALLER} ""
  ${EndIf}

  ; Its folder, for the next install, and Installed apps' entry. Installed apps runs the uninstaller
  ; with /P, past its confirm page, since Windows asks first; winget runs the quiet line, /S.
  ClearErrors
  WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" $INSTDIR
  WriteRegStr SHCTX "${UNINSTKEY}" "MainBinaryName" "${MAINBINARYNAME}.exe"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$\"$INSTDIR$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\" /P"
  WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" "1"
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" "1"
  !if "${HOMEPAGE}" != ""
    WriteRegStr SHCTX "${UNINSTKEY}" "URLInfoAbout" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "URLUpdateInfo" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "HelpLink" "${HOMEPAGE}"
  !endif
  ${If} ${Errors}
    !insertmacro Fail ${EXIT_REGISTRY} ""
  ${EndIf}

  ; The size Installed apps shows: only shown, so not checked
  ${GetSize} "$INSTDIR" "/M=uninstall.exe /S=0K /G=0" $0 $1 $2
  IntOp $0 $0 + ${ESTIMATEDSIZE}
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" "$0"

  ; and each value the uninstall and the next install need, read back as written
  !insertmacro Written "${MANUPRODUCTKEY}" "" "$INSTDIR"
  !insertmacro Written "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  !insertmacro Written "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  !insertmacro Written "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  !insertmacro Written "${UNINSTKEY}" "InstallLocation" "$\"$INSTDIR$\""
  !insertmacro Written "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\" /P"
  !insertmacro Written "${UNINSTKEY}" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"

  ; The Start menu entry and the desktop shortcut, made again on each install.
  CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"

  ; Auto close this page for passive mode
  ${If} $PassiveMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

Function .onInstSuccess
  ; /R: open the app, as this user, and say whether it started.
  StrCpy $R9 0
  ${GetOptions} $CMDLINE "/R" $R0
  ${IfNot} ${Errors}
    StrCpy $R0 ""
    nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
    Pop $R0
    ${IfThen} $R0 == "0" ${|} StrCpy $R9 1 ${|}
  ${EndIf}
  !insertmacro Report "done"
FunctionEnd

Function un.onInit
  ${GetOptions} $CMDLINE "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  !insertmacro TakeLock
  !insertmacro SetContext
FunctionEnd

Section Uninstall
  !insertmacro CloseApp

  ; Delete the app's files: each one there must go
  ClearErrors
  Delete "$INSTDIR\${MAINBINARYNAME}.exe"

  ; Delete resources
  {{#each resources}}
    Delete "$INSTDIR\\{{this.[1]}}"
  {{/each}}

  ; Delete external binaries
  {{#each binaries}}
    Delete "$INSTDIR\\{{this}}"
  {{/each}}

  ${If} ${Errors}
    !insertmacro Fail ${EXIT_FILES} "Some of Desktop Buddies' files couldn't be removed. Close it, then try again."
  ${EndIf}

  ; Delete app associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      !insertmacro APP_UNASSOCIATE "{{ext}}" "{{or association.name ext}}"
    {{/each}}
  {{/each}}

  ; Delete deep links
  {{#each deep_link_protocols as |protocol| ~}}
    ReadRegStr $R7 SHCTX "Software\Classes\\{{protocol}}\shell\open\command" ""
    ${If} $R7 == "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
      DeleteRegKey SHCTX "Software\Classes\\{{protocol}}"
    ${EndIf}
  {{/each}}

  ; Delete uninstaller
  Delete "$INSTDIR\uninstall.exe"

  {{#each resources_ancestors}}
  RMDir /REBOOTOK "$INSTDIR\\{{this}}"
  {{/each}}
  RMDir "$INSTDIR"

  !insertmacro DeleteAppUserModelId

  ; Remove the Start menu entry and the desktop shortcut, where they lead here
  !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
  !insertmacro IsShortcutTarget "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
    Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  ; Its registry entries: Installed apps', its folder, and Start with Windows. Each must be gone.
  DeleteRegKey SHCTX "${UNINSTKEY}"
  DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
  DeleteRegKey /ifempty SHCTX "${MANUKEY}"
  DeleteRegValue HKCU "${RUNKEY}" "${PRODUCTNAME}"
  !insertmacro Removed SHCTX "${UNINSTKEY}" "UninstallString"
  !insertmacro Removed SHCTX "${UNINSTKEY}" "DisplayName"
  !insertmacro Removed SHCTX "${MANUPRODUCTKEY}" ""
  !insertmacro Removed HKCU "${RUNKEY}" "${PRODUCTNAME}"

  ; Auto close if passive mode
  ${If} $PassiveMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

Function RestorePreviousInstallLocation
  ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""
  StrCmp $4 "" +2 0
    StrCpy $INSTDIR $4
FunctionEnd

Function un.SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd
