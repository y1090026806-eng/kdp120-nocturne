Option Explicit

Dim fso, shell, i, noOpen, scriptDir, url, ready, nodeExe, cmd, chromeExe
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

noOpen = False
For i = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(i)) = "--no-open" Then
    noOpen = True
  End If
Next

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:8787/"

Function IsServerReady(checkUrl)
  Dim http, statusCode, bodyText
  IsServerReady = False
  On Error Resume Next
  Err.Clear
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  If Err.Number <> 0 Then
    Err.Clear
    On Error GoTo 0
    Exit Function
  End If
  http.setTimeouts 500, 500, 500, 800
  http.Open "GET", checkUrl, False
  http.Send
  If Err.Number = 0 Then
    statusCode = http.Status
    If Err.Number = 0 And statusCode = 200 Then
      bodyText = Trim(http.responseText)
      If Err.Number = 0 And bodyText = "nocturne-kdp120" Then
        IsServerReady = True
      End If
    End If
  End If
  Err.Clear
  On Error GoTo 0
End Function

Function FindNodeExe()
  Dim candidates(2), idx, localAppData
  candidates(0) = "C:\Program Files\nodejs\node.exe"
  candidates(1) = "C:\Program Files (x86)\nodejs\node.exe"
  localAppData = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
  candidates(2) = localAppData & "\Programs\nodejs\node.exe"
  For idx = 0 To UBound(candidates)
    If fso.FileExists(candidates(idx)) Then
      FindNodeExe = candidates(idx)
      Exit Function
    End If
  Next
  FindNodeExe = "node.exe"
End Function

ready = IsServerReady(url & "__health")

If Not ready Then
  nodeExe = FindNodeExe()
  shell.CurrentDirectory = scriptDir
  cmd = """" & nodeExe & """ dev-server.mjs --no-open"
  On Error Resume Next
  shell.Run cmd, 0, False
  On Error GoTo 0

  For i = 1 To 30
    WScript.Sleep 150
    If IsServerReady(url & "__health") Then
      ready = True
      Exit For
    End If
  Next
End If

If ready Then
  If Not noOpen Then
    chromeExe = "C:\Program Files\Google\Chrome\Application\chrome.exe"
    If fso.FileExists(chromeExe) Then
      shell.Run """" & chromeExe & """ """ & url & """", 1, False
    Else
      shell.Run url, 1, False
    End If
  End If
Else
  MsgBox "Failed to start local server at " & url & vbCrLf & "Please verify Node.js is installed and port 8787 is free.", vbExclamation, "Nocturne KDP120"
End If