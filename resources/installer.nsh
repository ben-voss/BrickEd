; Copyright (c) 2021-2026 Ben Voß
; Licensed under the MIT License. See LICENCE in the project root.
; SPDX-License-Identifier: MIT

; The Windows installer's own steps (electron-builder.yml's nsis.include).
;
; Studio's .io files: BrickEd is added to their Open With list, as a program
; that can open them, with no icon of its own. The extension's default program
; (Studio's, or whatever the user chose) and its icon are left as they are.
; SHCTX is the machine's or the user's classes, as the install is for all
; users or one.

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\BrickEd.io" "" "BrickLink Studio Model"
  WriteRegStr SHCTX "Software\Classes\BrickEd.io\shell\open\command" "" '"$appExe" "%1"'
  WriteRegNone SHCTX "Software\Classes\.io\OpenWithProgids" "BrickEd.io"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\Classes\.io\OpenWithProgids" "BrickEd.io"
  DeleteRegKey SHCTX "Software\Classes\BrickEd.io"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
