Option Explicit
Dim shell, fso, root, mode, cmd, http, line, urlFile, url, n
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
mode = "open"
If WScript.Arguments.Count > 0 Then mode = WScript.Arguments(0)
cmd = """" & root & "\runtime\node.exe"" """ & root & "\runtime\manage.cjs"" run"
shell.Run cmd, 0, False
If mode = "run" Then WScript.Quit
urlFile = root & "\Smart Thinking Pro.url"
If Not fso.FileExists(urlFile) Then WScript.Quit
Set line = fso.OpenTextFile(urlFile, 1)
url = line.ReadAll
line.Close
url = Split(Split(url, "URL=")(1), vbLf)(0)
url = Trim(Replace(url, vbCr, ""))
For n = 1 To 180
  On Error Resume Next
  Err.Clear
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1000, 1000
  http.open "GET", url & "health", False
  http.send
  If Err.Number = 0 Then
    If http.status = 200 Then
      shell.Run url & "settings", 1, False
      WScript.Quit
    End If
  End If
  On Error GoTo 0
  WScript.Sleep 1000
Next
MsgBox "Smart Thinking Pro is still starting. Check Docker Desktop and the installation logs, then open the shortcut again.", 48, "Smart Thinking Pro"
