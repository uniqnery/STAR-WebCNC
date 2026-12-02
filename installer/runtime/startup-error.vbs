Option Explicit
Dim shell, answer
Set shell = CreateObject("WScript.Shell")
If WScript.Arguments.Count < 1 Then WScript.Quit
answer = MsgBox(WScript.Arguments(0) & vbCrLf & vbCrLf & "Open the log folder?", vbExclamation + vbYesNo, "Smart Thinking Pro startup")
If answer = vbYes And WScript.Arguments.Count > 1 Then
  shell.Run "explorer.exe """ & WScript.Arguments(1) & """", 1, False
End If
