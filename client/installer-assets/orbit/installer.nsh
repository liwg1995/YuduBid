; The standard electron-builder installer/uninstaller remains the only installation engine.
; All handshakes are scoped to this invocation's private NSIS plug-in directory.
!ifndef BUILD_UNINSTALLER
!ifdef APP_64
  Var orbitProcess
  Var orbitFolder
  Var orbitActive
  Var orbitNoDesktop
  Var orbitHandle
  Var orbitInstalled

  ; The host checks for open instances before verification and again immediately
  ; before commit. Preserve electron-builder's normal checks for every other path.
  !include "getProcessInfo.nsh"
  Var pid
  !macro customCheckAppRunning
    ${If} $orbitActive != "yes"
      !insertmacro IS_POWERSHELL_AVAILABLE
      !insertmacro _CHECK_APP_RUNNING
    ${EndIf}
  !macroend

  !macro _OrbitSkipShortcut _a _b _t _f
    StrCmp $orbitNoDesktop "yes" "${_t}" 0
    !insertmacro _isNoDesktopShortcut "${_a}" "${_b}" "${_t}" "${_f}"
  !macroend
  !undef isNoDesktopShortcut
  !define isNoDesktopShortcut '"" OrbitSkipShortcut ""'

  !macro customHeader
    !include "${PROJECT_DIR}\installer-assets\orbit\shortcut-icons.nsh"

    ; These two callbacks run in the original user process. No UI files,
    ; paths or launch commands are ever supplied to the elevated installer.
    Function orbitStage
      FileOpen $R1 "$orbitFolder\stage.tmp" w
      FileWriteUTF16LE $R1 "$R0"
      FileClose $R1
      Rename "$orbitFolder\stage.tmp" "$orbitFolder\stage.txt"
    FunctionEnd

    Function orbitInstalledAsAdmin
      StrCpy $orbitInstalled "yes"
    FunctionEnd

    Function orbitComplete
      ClearErrors
      FileOpen $R0 "$orbitFolder\done" w
      IfErrors orbitIncomplete
      FileClose $R0
      orbitChoice:
        System::Call 'kernel32::WaitForSingleObject(p $orbitHandle, i 65) i.r0'
        StrCmp $0 "258" 0 orbitExit
        IfFileExists "$orbitFolder\launch" 0 orbitChoice
      orbitExit:
      ${If} ${FileExists} "$orbitFolder\launch"
        ${StdUtils.ExecShellAsUser} $R0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" "--yudubid-orbit-launch"
      ${EndIf}
      ${StdUtils.WaitForProcEx} $R0 $orbitProcess
      ClearErrors
      Return
      orbitIncomplete:
        SetErrorLevel 2
        Quit
    FunctionEnd
  !macroend

  !macro customInit
    ; All-users upgrades keep the host unelevated. The UAC child uses the
    ; machine's own registered path, never the user-selected target.txt.
    ${If} ${UAC_IsInnerInstance}
    ${AndIf} $hasPerMachineInstallation == "1"
      !insertmacro UAC_AsUser_GetGlobalVar $orbitActive
      ${If} $orbitActive == "machine"
        !insertmacro UAC_AsUser_GetGlobalVar $orbitNoDesktop
        !insertmacro setInstallModePerAllUsers
        SetSilent silent
        InitPluginsDir
        StrCpy $R0 "$PLUGINSDIR\7z-out"
        !insertmacro UAC_AsUser_Call Function orbitStage ${UAC_SYNCREGISTERS}
      ${EndIf}
    ${EndIf}
    ; Keep stock behavior for command-line installs or ambiguous dual installations.
    ${StdUtils.GetAllParameters} $R0 "0"
    ${IfNot} ${Silent}
    ${AndIf} $R0 == ""
    ${AndIfNot} ${UAC_IsInnerInstance}
      ${If} $hasPerMachineInstallation == "1"
      ${AndIf} $hasPerUserInstallation == "1"
        Goto orbitClassic
      ${EndIf}
      InitPluginsDir
      StrCpy $orbitFolder "$PLUGINSDIR\orbit"
      SetOutPath "$orbitFolder"
      File "${PROJECT_DIR}\release\orbit-host\Orbit.exe"
      File "${PROJECT_DIR}\release\orbit-host\Orbit.exe.config"
      File "${PROJECT_DIR}\release\orbit-host\Microsoft.Web.WebView2.Core.dll"
      File "${PROJECT_DIR}\release\orbit-host\Microsoft.Web.WebView2.Wpf.dll"
      File "${PROJECT_DIR}\release\orbit-host\runtimes\win-x64\native\WebView2Loader.dll"
      File "${PROJECT_DIR}\release\orbit-host\LICENSE.txt"
      File "${PROJECT_DIR}\release\orbit-host\NOTICE.txt"
      SetOutPath "$orbitFolder\ui"
      File "${PROJECT_DIR}\installer-assets\orbit\ui\index.html"
      File "${PROJECT_DIR}\installer-assets\orbit\ui\orbit.css"
      File "${PROJECT_DIR}\installer-assets\orbit\ui\orbit.js"
      File "${PROJECT_DIR}\installer-assets\orbit\ui\kitten.js"
      File "/oname=icon.png" "${PROJECT_DIR}\assets\icon_256.png"
      SetOutPath "$orbitFolder"
      System::Call 'kernel32::GetCurrentProcessId() i.r0'
      ${StdUtils.ExecShellWaitEx} $R0 $orbitProcess "$orbitFolder\Orbit.exe" "open" '"$INSTDIR" "${VERSION}" "${PRODUCT_FILENAME}" ${APP_64_UNPACKED_SIZE} ${APP_64_HASH} $0 "$installMode"'
      StrCmp $R0 "ok" 0 orbitClassic
      ; StdUtils exposes hProc:XXXXXXXX. System::Call needs the numeric handle.
      StrCpy $orbitHandle $orbitProcess "" 6
      StrCpy $orbitHandle "0x$orbitHandle"

      orbitWait:
        System::Call 'kernel32::WaitForSingleObject(p $orbitHandle, i 65) i.r0'
        StrCmp $0 "258" 0 orbitExited
        IfFileExists "$orbitFolder\prepare" 0 orbitWait
        ; NSIS deduplicates this identical uncompressed data block with the built-in x64 payload.
        ; The host checks the packaged SHA-512 before we let NSIS change a previous installation.
        SetCompress off
        File "/oname=payload.7z" "${APP_64}"
        !ifdef COMPRESS
          SetCompress "${COMPRESS}"
        !endif
        ClearErrors
        FileOpen $R0 "$orbitFolder\packed" w
        IfErrors orbitFailed
        FileClose $R0
      orbitVerify:
        System::Call 'kernel32::WaitForSingleObject(p $orbitHandle, i 65) i.r0'
        StrCmp $0 "258" 0 orbitExited
        IfFileExists "$orbitFolder\commit" 0 orbitVerify
        Delete "$orbitFolder\payload.7z"
        ClearErrors
        FileOpen $R0 "$orbitFolder\target.txt" r
        FileReadUTF16LE $R0 $R1
        FileClose $R0
        IfErrors orbitFailed
        StrCmp $R1 "" orbitFailed
        IfFileExists "$orbitFolder\no-shortcut" 0 +2
          StrCpy $orbitNoDesktop "yes"
        ${If} $installMode == "all"
          StrCmp $R1 "$INSTDIR" 0 orbitFailed
          ${IfNot} ${UAC_IsAdmin}
            StrCpy $orbitActive "machine"
            !insertmacro UAC_RunElevated
            StrCmp $0 "0" 0 orbitFailed
            StrCmp $1 "1" 0 orbitFailed
            StrCmp $2 "0" 0 orbitFailed
            StrCmp $orbitInstalled "yes" 0 orbitFailed
            Call orbitComplete
            SetErrorLevel 0
            Quit
          ${EndIf}
        ${Else}
          StrCpy $INSTDIR "$R1"
        ${EndIf}
        StrCpy $orbitActive "yes"
        SetSilent silent
        Goto orbitReady

      orbitExited:
        ${StdUtils.WaitForProcEx} $R0 $orbitProcess
        IfFileExists "$orbitFolder\cancel" 0 orbitClassic
        SetErrorLevel 1
        Quit
      orbitFailed:
        SetErrorLevel 2
        Quit
      orbitClassic:
        SetOutPath "$TEMP"
      orbitReady:
        ClearErrors
    ${EndIf}
  !macroend

  !macro customInstall
    ${If} $orbitActive == "yes"
    ${OrIf} $orbitActive == "machine"
      IfFileExists "$appExe" 0 orbitIncomplete
      IfFileExists "$INSTDIR\resources\app.asar" 0 orbitIncomplete
      IfFileExists "$INSTDIR\${UNINSTALL_FILENAME}" 0 orbitIncomplete
      Call orbitRefreshInstalledIcons
      ${If} $orbitActive == "machine"
        !insertmacro UAC_AsUser_Call Function orbitInstalledAsAdmin 0
      ${Else}
        Call orbitComplete
      ${EndIf}
      Goto orbitFinished
      orbitIncomplete:
        SetErrorLevel 2
        Quit
      orbitFinished:
        ClearErrors
    ${Else}
      ; Stock UI and command-line installs share the same post-install hook.
      Call orbitRefreshInstalledIcons
    ${EndIf}
  !macroend
!endif
!endif
