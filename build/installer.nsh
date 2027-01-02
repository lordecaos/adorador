; Adorador: libera o firewall do Windows na instalação para o
; controle pelo celular (porta TCP 4780) funcionar sem comando manual.
; Roda elevado (perMachine). Se o netsh falhar, a instalação continua.
!macro customInstall
  DetailPrint "Liberando o controle pelo celular no firewall (porta 4780)..."
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Adorador celular"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Adorador celular" dir=in action=allow protocol=TCP localport=4780 profile=private,domain,public'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Adorador programa" dir=in action=allow program="$INSTDIR\Adorador.exe" enable=yes profile=private,domain,public'
!macroend
!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Adorador celular"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Adorador programa"'
!macroend
