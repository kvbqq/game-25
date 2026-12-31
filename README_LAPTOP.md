# GAME25 na drugim komputerze

Do prowadzenia wydarzenia wystarczy [panel na Vercelu](https://game25-peach.vercel.app/admin) i [instrukcja prowadzącego](docs/ADMIN_EVENT.md). Poniższe kroki służą do pracy nad kodem na Windows w PowerShell.

## 1. Pobranie i uruchomienie

Zainstaluj Git dla Windows, Node.js 24 lub 26 i npm 11 lub nowsze. Zaloguj się do GitHuba kontem z dostępem do prywatnego repozytorium. Przy pierwszym pobraniu Git może otworzyć przeglądarkę.

```powershell
git clone --branch main https://github.com/kornelex60/GAME25.git
Set-Location GAME25
npm.cmd ci
Copy-Item .env.example .env.local
notepad.exe .env.local
```

W pliku `.env.local` zastąp przykłady danymi istniejącego projektu Supabase **game25-dev**.

- `VITE_SUPABASE_URL=https://piuiewafydqazztrvtgt.supabase.co`
- Do `VITE_SUPABASE_PUBLISHABLE_KEY` wklej publiczny klucz `sb_publishable_…` z **Project Settings → API Keys**. Klucze serwerowe i hasła nie mogą trafić do tego pliku.
- Dla pracy na laptopie zostaw `VITE_APP_BASE_URL=` puste. Dla QR w Wi-Fi wpisz adres laptopa z portem 5173, np. `http://192.168.1.50:5173`, i uruchom serwer z opcją `-- --host 0.0.0.0`.
- `VITE_TURNSTILE_SITE_KEY` uzupełnij publicznym kluczem witryny tylko przy włączonej CAPTCHA.

Zapisz plik i wykonaj `npm.cmd run dev`. Otwórz [panel](http://localhost:5173/admin), a TV uruchom przez **Otwórz ekran TV**. Telefon korzysta z `/play`. Testuj wyłącznie w turnieju testowym, bo lokalna aplikacja używa wspólnej bazy. Pięć filmów pobiera TV z Supabase Storage. Nie trzeba kopiować MP4 ani uruchamiać importu.

## 2. Poprawki i wdrożenie

Przed pracą na istniejącej kopii wykonaj `git pull --ff-only origin main`. Po zmianach uruchom `npm.cmd run lint`, `npm.cmd run typecheck`, odpowiednie testy oraz `npm.cmd run build`. Przejrzyj `git status`, dodaj tylko wybrane pliki, zapisz commit i wykonaj `git push origin main`.

**Supabase.** Migracje 001–041 są już zastosowane. Przy nowych migracjach zaloguj się przez `npx.cmd supabase login`, następnie sprawdź `npm.cmd run db:status` i `npm.cmd run db:plan`. Polecenia wskazują game25-dev. Tylko dla sprawdzonych, oczekiwanych zmian użyj `npm.cmd run db:push -- --yes` i ponownie sprawdź plan. Nie resetuj bazy.

**Vercel.** W chwili tworzenia kopii projekt nie był połączony z GitHubem. Na nowym laptopie jednorazowo połącz katalog z istniejącym projektem.

```powershell
npm.cmd install --global vercel
vercel.cmd login
vercel.cmd link --scope thegame5 --project game25
vercel.cmd project inspect game25 --scope thegame5
```

Sprawdź, czy wybrano istniejący projekt `thegame5/game25`. Po zatwierdzeniu poprawki uruchom `vercel.cmd deploy --prod --scope thegame5` i sprawdź [publiczny adres](https://game25-peach.vercel.app) w pokoju testowym. Zachowaj istniejące zmienne środowiskowe Vercela. Nie dodawaj do Git lokalnych ustawień, danych logowania, sesji ani filmów.
