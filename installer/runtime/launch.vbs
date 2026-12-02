Option Explicit
Dim shell, fso, root, mode, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
mode = "open"
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments(0) = "run" Then mode = "run"
End If
' Node owns URL parsing, bounded readiness checks and readable startup diagnostics.
cmd = """" & root & "\runtime\node.exe"" """ & root & "\runtime\manage.cjs"" " & mode
shell.Run cmd, 0, False
