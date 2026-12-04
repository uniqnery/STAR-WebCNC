Option Explicit
Dim shell, answer, title
Set shell = CreateObject("WScript.Shell")
If WScript.Arguments.Count < 1 Then WScript.Quit
title = "Smart Thinking Pro startup"
If WScript.Arguments.Count > 2 Then title = WScript.Arguments(2)
answer = MsgBox(WScript.Arguments(0) & vbCrLf & vbCrLf & "Open the log folder?", vbExclamation + vbYesNo, title)
If answer = vbYes And WScript.Arguments.Count > 1 Then
  shell.Run "explorer.exe """ & WScript.Arguments(1) & """", 1, False
End If
