!include "Win\COM.nsh"

; A process that cached EXE,0 can retain the old image even after SHUpdateImage.
; Keep this new location stable across upgrades for renamed or pinned copies.
!define ORBIT_ICON_PATH "$INSTDIR\resources\app.asar.unpacked\assets\icon.ico"

; R3 = existing installer shortcut. Keep its AppUserModelID, arguments,
; working directory and any icon chosen by the user.
Function orbitSetShortcutIcon
  IfFileExists "$R3" 0 done
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  StrCmp $0 0 done
  ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
  StrCmp $1 0 releaseLink
  ${IPersistFile::Load} $1 '(R3,0).r2'
  StrCmp $2 0 0 releaseFile
  ; SLGP_RAWPATH avoids resolving or launching a missing target.
  ${IShellLink::GetPath} $0 '(.r3,${NSIS_MAX_STRLEN},0,4).r2'
  StrCmp $2 0 0 releaseFile
  StrCmp $3 "$appExe" 0 releaseFile
  ${IShellLink::GetIconLocation} $0 '(.r3,${NSIS_MAX_STRLEN},.r4).r2'
  StrCmp $2 0 0 releaseFile
  StrCmp $4 0 0 releaseFile
  ${If} $3 != ""
  ${AndIf} $3 != "$appExe"
    Goto releaseFile
  ${EndIf}
  ${IShellLink::SetIconLocation} $0 '("${ORBIT_ICON_PATH}",0).r2'
  StrCmp $2 0 0 releaseFile
  ${IPersistFile::Save} $1 '(R3,1).r2'
  ${If} $2 != 0
    DetailPrint "快捷方式保留原图标（错误码 $2）"
  ${EndIf}
  releaseFile:
    ${IUnknown::Release} $1 ""
  releaseLink:
    ${IUnknown::Release} $0 ""
  done:
FunctionEnd

; The installer may be elevated. R0..R2 carry the actual install paths
; back to the user's Explorer session, including all-users shortcuts.
Function orbitRefreshIcons
  IfFileExists "$R0" 0 refreshDone
  ; SHFILEINFOW = HICON + two DWORDs + WCHAR[260] + WCHAR[80].
  !define /math ORBIT_SHFILEINFO_SIZE ${NSIS_PTR_SIZE} + 688
  System::Alloc ${ORBIT_SHFILEINFO_SIZE}
  Pop $0
  ${If} $0 P<> 0
    ; SHGFI_SYSICONINDEX. Icon 0 is also used by legacy shortcuts.
    System::Call 'shell32::SHGetFileInfoW(w R0, i 0, p r0, i ${ORBIT_SHFILEINFO_SIZE}, i 0x4000) p.r1'
    ${If} $1 P<> 0
      System::Call '*$0(p, i .r1)'
      ${If} $1 >= 0
        System::Call 'shell32::SHUpdateImageW(w R0, i 0, i 0, i r1)'
        DetailPrint "已通知 Windows 刷新应用图标（索引 $1）"
      ${EndIf}
    ${EndIf}
    System::Free $0
  ${EndIf}
  ; SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSHNOWAIT.
  System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x3005, w R0, p 0)'
  ${If} $R1 != ""
  ${AndIf} ${FileExists} "$R1"
    System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x3005, w R1, p 0)'
  ${EndIf}
  ${If} ${FileExists} "$R2"
    System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x3005, w R2, p 0)'
  ${EndIf}
  refreshDone:
FunctionEnd

Function orbitRefreshInstalledIcons
  System::Store "s"
  StrCpy $R0 "$appExe"
  StrCpy $R1 "$newDesktopLink"
  StrCpy $R2 "$newStartMenuLink"
  ${If} ${isNoDesktopShortcut}
    StrCpy $R1 ""
  ${EndIf}
  ; Update links with the installer's permissions. Notification must happen
  ; afterwards in the original user's session, even if the ICO was unavailable.
  ${If} ${FileExists} "${ORBIT_ICON_PATH}"
    ${If} $R1 != ""
      StrCpy $R3 $R1
      Call orbitSetShortcutIcon
    ${EndIf}
    StrCpy $R3 $R2
    Call orbitSetShortcutIcon
  ${EndIf}
  ${If} ${UAC_IsInnerInstance}
    !insertmacro UAC_AsUser_Call Function orbitRefreshIcons ${UAC_SYNCREGISTERS}
  ${Else}
    Call orbitRefreshIcons
  ${EndIf}
  System::Store "l"
  ClearErrors
FunctionEnd
