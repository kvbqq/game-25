# GAME25 na drugim komputerze

Do prowadzenia wystarczy przeglądarka, adres własnego wdrożenia z dopiskiem `/admin` i konto administratora. [Instrukcja uruchomienia gry dla 10 osób](HOSTING.md) opisuje założenie własnego projektu, połączenie z bazą oraz dołączanie telefonów i TV.

Do pracy na Windows zainstaluj Git, Node.js 24 lub 26 i npm 11. W PowerShell uruchom poniższe komendy.

```powershell
git clone --branch feat/hosting-10-players https://github.com/kvbqq/game-25.git game25-online
Set-Location game25-online
npm.cmd ci
Copy-Item .env.example .env.local
notepad.exe .env.local
```

Uzupełnij publiczny adres i klucz własnego Supabase. Uruchom `npm.cmd run dev`. Aby korzystać z poleceń bazy, ustaw w bieżącym terminalu `$env:GAME25_PROJECT_REF = 'IDENTYFIKATOR'`. Zastąp IDENTYFIKATOR wartością z własnego projektu. Lokalna aplikacja używa tej samej bazy, którą wskazuje jej konfiguracja.
