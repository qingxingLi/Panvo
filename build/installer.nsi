; Panvo Browser Windows NSIS Installer (Per-User, Modern UI 2)
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "1.0.2"
!endif
!ifndef APP_VI_VERSION
  !define APP_VI_VERSION "${APP_VERSION}.0"
!endif
!ifndef APP_ARCH
  !define APP_ARCH "x64"
!endif
!ifndef SOURCE_DIR
  !define SOURCE_DIR "..\dist\Panvo-win32-x64"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\dist\Panvo-Setup-${APP_VERSION}-win-${APP_ARCH}.exe"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "..\build\icon.ico"
!endif

!define APP_NAME "Panvo"
!define APP_EXE "Panvo.exe"
!define APP_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Panvo"

Name "${APP_NAME} ${APP_VERSION} (${APP_ARCH})"
OutFile "${OUT_FILE}"
Unicode True
ManifestDPIAwareness PerMonitorV2
SetFont "Microsoft YaHei UI" 9
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${APP_REG_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

VIProductVersion "${APP_VI_VERSION}"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "Panvo"
VIAddVersionKey "FileDescription" "${APP_NAME} Installer (${APP_ARCH})"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 ${APP_NAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetRegView 64
  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*.*"

  ; Start Menu & Desktop Shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0

  ; Write Uninstaller & Add/Remove Programs metadata
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${APP_REG_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${APP_REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${APP_REG_KEY}" "Publisher" "Panvo"
  WriteRegStr HKCU "${APP_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APP_REG_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${APP_REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${APP_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APP_REG_KEY}" "NoRepair" 1

  ; Register as HTTP/HTTPS browser capability (for Windows Default Apps)
  WriteRegStr HKCU "Software\Classes\PanvoHTML" "" "Panvo HTML Document"
  WriteRegStr HKCU "Software\Classes\PanvoHTML\DefaultIcon" "" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "Software\Classes\PanvoHTML\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Panvo" "" "${APP_NAME}"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Panvo\Capabilities" "ApplicationName" "${APP_NAME}"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Panvo\Capabilities" "ApplicationDescription" "Panvo Web OS Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Panvo\Capabilities\URLAssociations" "http" "PanvoHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Panvo\Capabilities\URLAssociations" "https" "PanvoHTML"
  WriteRegStr HKCU "Software\RegisteredApplications" "Panvo" "Software\Clients\StartMenuInternet\Panvo\Capabilities"

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${APP_REG_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  SetRegView 64
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  RMDir /r "$INSTDIR"

  DeleteRegKey HKCU "${APP_REG_KEY}"
  DeleteRegKey HKCU "Software\Classes\PanvoHTML"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Panvo"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Panvo"
SectionEnd
