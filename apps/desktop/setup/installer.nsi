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
;   uninstaller 25, the registry 26, WebView2 27, the Start menu entry 28. The desktop shortcut is a
;   nicety: the report says whether it was made.
; - It installs only into a folder that isn't there, is empty, or is already Desktop Buddies' (its
;   exe in it, or the folder Installed apps has): any other exits with 29, nothing written.
; - Its uninstaller has no "delete app data" box and nothing that deletes the buddies, in %APPDATA% or
;   %LOCALAPPDATA%: it removes the program folder, and the shortcuts, Installed apps' entry, the folder
;   for the next install and the Run value only where they lead into that folder, so an old copy
;   elsewhere never takes the current install's away. An install writes it over the old uninstaller,
;   the one with the box.
; - It says what it did in setup-report.txt in its %TEMP%, if that file is there already (the setup
;   window makes it): the folder as it starts, then the version, the folder, whether it opened the
;   app and whether it made the desktop shortcut, once it's done.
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
!define EXIT_SHORTCUT 28
!define EXIT_FOLDER 29

Var PassiveMode
Var NoCloseMode
Var DesktopLink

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
  ; No mutex at all (something else by that name, an event say) is no lock either: never go on without one.
  ${If} $0 P= 0
  ${OrIf} $1 = 183 ; ERROR_ALREADY_EXISTS
  ${OrIf} $1 = 5 ; ERROR_ACCESS_DENIED
    !insertmacro Fail ${EXIT_BUSY} "Another Desktop Buddies setup is running. Let it finish, then try again."
  ${EndIf}
!macroend

; Whether $INSTDIR may take this install: not there, empty, or Desktop Buddies' already (its exe in
; it, which an install writes first, or the folder Installed apps has). An uninstall.exe proves
; nothing: plenty of apps have one. Anything else is someone else's folder: 29, nothing written.
!macro CheckFolder
  ${DirState} "$INSTDIR" $R7
  ${If} $R7 = 1
  ${AndIfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ReadRegStr $R6 SHCTX "${UNINSTKEY}" "InstallLocation"
    ${If} $R6 != "$\"$INSTDIR$\""
    ${AndIf} $R6 != "$INSTDIR"
      !insertmacro Fail ${EXIT_FOLDER} ""
    ${EndIf}
  ${ElseIf} ${FileExists} "$INSTDIR"
  ${AndIfNot} ${FileExists} "$INSTDIR\*.*"
    ; a file, not a folder
    !insertmacro Fail ${EXIT_FOLDER} ""
  ${EndIf}
!macroend

; WebView2's version, as its installs register it, in $4: "" if none says it's installed. A "pv" of
; 0.0.0.0 is a leftover of one that's gone, so it counts as none, in each key read.
!macro WebView2Version
  StrCpy $4 ""
  ${If} ${RunningX64}
    ReadRegStr $5 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${Else}
    ReadRegStr $5 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${EndIf}
  ${If} $5 != ""
  ${AndIf} $5 != "0.0.0.0"
    StrCpy $4 $5
  ${EndIf}
  ReadRegStr $5 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2APPGUID}" "pv"
  ${If} $4 == ""
  ${AndIf} $5 != ""
  ${AndIf} $5 != "0.0.0.0"
    StrCpy $4 $5
  ${EndIf}
!macroend

; Sets a shortcut's AppUserModelID to the app's, as utils.nsh's SetLnkAppUserModelId does, and says in
; $R5 whether every step of it worked (1) or not (0).
!macro SetShortcutId shortcut
  StrCpy $R5 0
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("${shortcut}", ${STGM_READWRITE})i.r6'
      ${If} $6 >= 0
        ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r2)'
        ${If} $2 P<> 0
          System::Call 'Oleaut32::SysAllocString(w "${BUNDLEID}") i.r3'
          System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r4'
          System::Call '*${SYSSTRUCT_PROPVARIANT}(${VT_BSTR},,&i4 $3)p.r5'
          ${IPropertyStore::SetValue} $2 '($4,$5)i.r6'
          ${If} $6 >= 0
            ${IPropertyStore::Commit} $2 '()i.r6'
            ${If} $6 >= 0
              ${IPersistFile::Save} $1 '("${shortcut}",1)i.r6'
              ${IfThen} $6 >= 0 ${|} StrCpy $R5 1 ${|}
            ${EndIf}
          ${EndIf}
          System::Call 'Oleaut32::SysFreeString($3)'
          System::Free $4
          System::Free $5
          ${IUnknown::Release} $2 ""
        ${EndIf}
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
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
        FileWriteUTF16LE $R8 "version=${VERSION}$\r$\nlaunched=$R9$\r$\ndesktop=$DesktopLink$\r$\ndone=1$\r$\n"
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
  !insertmacro CheckFolder

  ; With /NOCLOSE, an open app stops it here, before even WebView2.
  ${If} $NoCloseMode = 1
    !insertmacro CloseApp
  ${EndIf}
FunctionEnd

Section WebView2
  ; Skipped if WebView2 is installed already
  !insertmacro WebView2Version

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
      ; ExecWait sets the error flag, and no code, if it couldn't start it at all
      StrCpy $1 ""
      ClearErrors
      ExecWait '"$6" ${WEBVIEW2INSTALLERARGS} /install' $1
      ${If} ${Errors}
        DetailPrint "WebView2's installer couldn't be started"
        !insertmacro Fail ${EXIT_WEBVIEW2} ""
      ${EndIf}
      ${If} $1 != "0"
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

  ; The main executable first, so a folder this install has written to is Desktop Buddies' from the
  ; start (CheckFolder), even if a step after fails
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

  ; The uninstaller, over any there was: an older one, with its box, goes.
  ClearErrors
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ${If} ${Errors}
    !insertmacro Fail ${EXIT_UNINSTALLER} ""
  ${EndIf}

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

  ; The Start menu entry, with the app's id (notifications and the taskbar go by it): both needed.
  ClearErrors
  CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  ${If} ${Errors}
    !insertmacro Fail ${EXIT_SHORTCUT} ""
  ${EndIf}
  !insertmacro SetShortcutId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${If} $R5 <> 1
    !insertmacro Fail ${EXIT_SHORTCUT} ""
  ${EndIf}
  ; The desktop shortcut: a nicety, made if it can be, and the report says whether it was.
  StrCpy $DesktopLink 0
  ClearErrors
  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  ${IfNot} ${Errors}
    !insertmacro SetShortcutId "$DESKTOP\${PRODUCTNAME}.lnk"
    StrCpy $DesktopLink $R5
  ${EndIf}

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

  ; Its registry entries: Installed apps', the folder for the next install, and Start with Windows,
  ; each only where it leads into this folder. Another install, in another folder, keeps its own.
  ; Each one removed must be gone.
  ReadRegStr $R7 SHCTX "${UNINSTKEY}" "InstallLocation"
  ${If} $R7 == "$\"$INSTDIR$\""
  ${OrIf} $R7 == "$INSTDIR"
    ; the app's jump list goes with the install Installed apps has
    !insertmacro DeleteAppUserModelId
    DeleteRegKey SHCTX "${UNINSTKEY}"
    !insertmacro Removed SHCTX "${UNINSTKEY}" "UninstallString"
    !insertmacro Removed SHCTX "${UNINSTKEY}" "DisplayName"
  ${EndIf}
  ReadRegStr $R7 SHCTX "${MANUPRODUCTKEY}" ""
  ${If} $R7 == "$INSTDIR"
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    !insertmacro Removed SHCTX "${MANUPRODUCTKEY}" ""
  ${EndIf}
  DeleteRegKey /ifempty SHCTX "${MANUKEY}"
  ReadRegStr $R7 HKCU "${RUNKEY}" "${PRODUCTNAME}"
  ${If} $R7 == "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  ${OrIf} $R7 == "$INSTDIR\${MAINBINARYNAME}.exe"
    DeleteRegValue HKCU "${RUNKEY}" "${PRODUCTNAME}"
    !insertmacro Removed HKCU "${RUNKEY}" "${PRODUCTNAME}"
  ${EndIf}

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
