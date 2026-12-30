; Our apps install for one user, without admin rights, so a folder like Program Files can't be written to and NSIS
; only offers Abort, Retry or Ignore. This asks for admin permission or another folder before any file is copied.
;
; Permission makes the folder writable for this user and the installer carries on without admin rights. Running it
; all as admin would break later updates, and would install for the wrong user when someone else's password is used.

!define /math INSTALL_FOLDER_DIALOG_SIZE 16 * ${NSIS_PTR_SIZE}
!define /redef /math INSTALL_FOLDER_DIALOG_SIZE ${INSTALL_FOLDER_DIALOG_SIZE} + 32
!define INSTALL_FOLDER_ALLOW 101
!define INSTALL_FOLDER_CHOOSE 102

!macro NSIS_HOOK_PREINSTALL
  ; Nobody can answer a silent install.
  ${IfNot} ${Silent}
    ${Do}
      !insertmacro INSTALL_FOLDER_WRITABLE $0
      ${If} $0 = 1
        ${ExitDo}
      ${EndIf}

      !insertmacro INSTALL_FOLDER_OWN
      !insertmacro INSTALL_FOLDER_ASK $0
      ${If} $0 = ${INSTALL_FOLDER_ALLOW}
        !insertmacro INSTALL_FOLDER_GRANT
      ${ElseIf} $0 = ${INSTALL_FOLDER_CHOOSE}
        nsDialogs::SelectFolderDialog "Choose where to install ${PRODUCTNAME}" "$LOCALAPPDATA"
        Pop $0
        ${If} $0 != "error"
          StrCpy $INSTDIR $0
          !insertmacro INSTALL_FOLDER_OWN
        ${EndIf}
      ${Else}
        Quit
      ${EndIf}
    ${Loop}
  ${EndIf}
!macroend

; Creates the folder if it can, and leaves the installer writing to it.
!macro INSTALL_FOLDER_WRITABLE RESULT
  SetOutPath $INSTDIR
  ClearErrors
  FileOpen ${RESULT} "$INSTDIR\.install-check" w
  ${If} ${Errors}
    StrCpy ${RESULT} 0
  ${Else}
    FileClose ${RESULT}
    Delete "$INSTDIR\.install-check"
    StrCpy ${RESULT} 1
  ${EndIf}
!macroend

; Never take over a folder shared with other apps, such as Program Files itself.
!macro INSTALL_FOLDER_OWN
  ${GetFileName} $INSTDIR $0
  ${If} $0 != "${PRODUCTNAME}"
    StrCpy $INSTDIR "$INSTDIR\${PRODUCTNAME}"
  ${EndIf}
!macroend

; A task dialog, because a message box can't name its buttons.
!macro INSTALL_FOLDER_ASK RESULT
  System::Call '*(&w1024 "Windows needs admin permission to install ${PRODUCTNAME} here")p.r1'
  System::Call '*(&w1024 "$INSTDIR")p.r2'
  System::Call '*(&w128 "Allow as admin")p.r3'
  System::Call '*(&w128 "Choose a different folder")p.r4'
  System::Call '*(&w128 "${PRODUCTNAME} Setup")p.r5'
  System::Call '*(i ${INSTALL_FOLDER_ALLOW}, p r3, i ${INSTALL_FOLDER_CHOOSE}, p r4)p.r6'
  ; TASKDIALOGCONFIG: 0x8 is the Cancel button, 0xFFFC the shield icon.
  System::Call '*(i ${INSTALL_FOLDER_DIALOG_SIZE}, p $HWNDPARENT, p 0, i 0, i 0x8, p r5, p 0xFFFC, p r1, p r2, i 2, p r6, i ${INSTALL_FOLDER_CHOOSE}, i 0, p 0, i 0, p 0, p 0, p 0, p 0, p 0, p 0, p 0, p 0, i 0)p.r7'
  System::Call 'comctl32::TaskDialogIndirect(p r7, *i .r8, p 0, p 0)'
  StrCpy ${RESULT} $8
!macroend

!macro INSTALL_FOLDER_GRANT
  ReadEnvStr $1 USERDOMAIN
  ReadEnvStr $2 USERNAME
  ; Declining the Windows prompt leaves the folder as it was, so the next check asks again.
  ExecShellWait "runas" "$SYSDIR\cmd.exe" '/c "mkdir "$INSTDIR" & "$SYSDIR\icacls.exe" "$INSTDIR" /grant "$1\$2:(OI)(CI)M" /T"' SW_HIDE
!macroend
