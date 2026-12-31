# GAME25

Lokalna aplikacja turniejowa z poczekalnią i silnikiem opartymi na Supabase. Panel administratora, uczestnik i ekran TV korzystają z odrębnych sesji. Dostępne są trzykolorowa Mniejszość, Targ V2, Dyktator, Środkowy Wyścig, Bunt na Statku i oficjalny ranking.

## Konfiguracja projektu deweloperskiego Supabase

1. Zainstaluj zależności, zaloguj lokalne Supabase CLI i połącz katalog z projektem deweloperskim. Na komputerze z aktywnym logowaniem i istniejącym połączeniem przejdź do sprawdzenia historii.

   ```powershell
   npm.cmd ci
   npx.cmd supabase login
   npx.cmd supabase link --project-ref piuiewafydqazztrvtgt
   npm.cmd run db:status
   npm.cmd run db:plan
   ```

   Polecenia npm wskazują wyłącznie `game25-dev` (`piuiewafydqazztrvtgt`) przez `--remote=<ref>`. `db:status` porównuje lokalne wersje z historią zdalną, `db:plan` pokazuje plan bez stosowania zmian, a `db:push` stosuje oczekujące pliki z [supabase/migrations](supabase/migrations). Te polecenia nie wymagają Dockera. [Supabase CLI i cele zdalne](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)

   Przy kolejnych etapach programowania dodaj nowy plik migracji, wykonaj `npm.cmd run check` i testy odpowiednie dla zmiany. Sprawdź `npm.cmd run db:status` i `npm.cmd run db:plan`. Jeśli plan obejmuje wyłącznie zweryfikowane, niedestrukcyjne migracje, wdroż je w tym samym etapie poleceniem `npm.cmd run db:push -- --yes`. Po wdrożeniu ponownie sprawdź historię, pusty plan i działanie zmienionej funkcji. Zgoda na ten proces obejmuje projekt `game25-dev`.

   Gdy historia wskazuje rozbieżność po ręcznym uruchomieniu SQL, porównaj rzeczywiste definicje i ustawienia bazy z oczekiwanym stanem. Oznacz przez `migration repair --status applied` wyłącznie potwierdzone wersje. Plan pokazuje różnice w historii, więc sam nie wykrywa ręcznie zastosowanego SQL. Zmiany wprowadzaj nowymi plikami, zachowując istniejące dane i treść zastosowanych migracji. [Wdrażanie migracji Supabase](https://supabase.com/docs/guides/deployment/database-migrations)

   Po migracji `01300` sprawdź w **Integrations → Cron**, czy `game25-automation` działa co 2 sekundy. W SQL Editor sprawdź, czy `last_tick_at` jest świeże. Przy braku potwierdzenia panel wstrzymuje automatyczny start. Zadania sekundowe wymagają zgodnej wersji PostgreSQL i aktywnego projektu. Na planie Free projekt może zostać wstrzymany za nieaktywność. [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart) · [Plan Free](https://supabase.com/docs/guides/platform/billing-on-supabase)

   ```sql
   select jobname, schedule, active
   from cron.job where jobname = 'game25-automation';

   select last_tick_at, now() - last_tick_at as od_ostatniego_wywolania
   from game25_private.automation_health;

   select d.status, d.start_time, d.end_time, d.return_message
   from cron.job_run_details d
   join cron.job j using (jobid)
   where j.jobname = 'game25-automation'
   order by d.runid desc
   limit 5;
   ```

2. W **Authentication → Sign In / Providers** włącz **Allow anonymous sign-ins** i sprawdź, czy projekt zezwala na tworzenie użytkowników. Upewnij się, że dostawca **Email** jest włączony na potrzeby konta administratora. [Konfiguracja Supabase Auth](https://supabase.com/docs/guides/auth/general-configuration)
3. W **Authentication → Users → Add user → Create user** utwórz stałe konto administratora z e-mailem i silnym, unikalnym hasłem. Potwierdź adres e-mail konta lub zaznacz opcję automatycznego potwierdzenia przy tworzeniu tego zaufanego konta, jeśli Dashboard ją udostępnia. Skopiuj **User UID** utworzonego użytkownika.
4. W **SQL Editor** wklej poniższe polecenie i w obydwu miejscach zastąp przykładowy UUID identyfikatorem tego konta. Ostatnie zapytanie powinno zwrócić dokładnie jeden wiersz.

   ```sql
   insert into game25_private.admins (user_id)
   select id from auth.users
   where id = '00000000-0000-0000-0000-000000000000'::uuid
     and not coalesce(is_anonymous, false)
   on conflict do nothing;

   select user_id from game25_private.admins
   where user_id = '00000000-0000-0000-0000-000000000000'::uuid;
   ```

5. Jeśli w projekcie włączono ochronę CAPTCHA, skonfiguruj **Cloudflare Turnstile**. W Supabase ustaw jego klucz tajny w **Authentication → Bot and Abuse Protection**, a publiczny klucz witryny zapisz jako `VITE_TURNSTILE_SITE_KEY`. Host używany w przeglądarce musi być dozwolony w konfiguracji widgetu. W prywatnym teście LAN bez CAPTCHA działają limity Supabase Auth i limity prób w bazie. Włącz CAPTCHA przed udostępnieniem aplikacji poza zaufaną siecią. [Ochrona CAPTCHA w Supabase](https://supabase.com/docs/guides/auth/auth-captcha)

## Uruchomienie na Windows i próba na telefonie

Użyj Node.js 24 lub 26 LTS, npm 11 lub nowszego i Git. `.env.local` ma zawierać `VITE_SUPABASE_URL` i `VITE_SUPABASE_PUBLISHABLE_KEY` typu `sb_publishable_`. Zapisz plik w UTF-8 bez BOM. Do przeglądarki trafiają wyłącznie ustawienia publiczne. Hasło administratora wpisujesz w formularzu logowania.

W PowerShell uruchom `ipconfig`, odczytaj adres IPv4 laptopa przy aktywnym połączeniu Wi-Fi i zapisz go w `.env.local`, np. `VITE_APP_BASE_URL=http://192.168.1.50:5173`. Podstaw własny adres. Potem uruchom:

```powershell
npm.cmd ci
npm.cmd run dev -- --host 0.0.0.0 --strictPort
```

1. Na laptopie otwórz `http://localhost:5173/admin`, zaloguj się i kliknij **Utwórz turniej** oraz **Otwórz rejestrację**.
2. Otwórz **Otwórz ekran TV** z panelu. Wyświetl kartę na telewizorze z rozszerzonego pulpitu albo otwórz wygenerowany link w zaufanej przeglądarce TV. Przy pierwszym wejściu kliknij **Połącz ekran**. Link TV udostępnia dostęp do poczekalni temu ekranowi, więc przekazuj go prywatnie.
3. Podłącz telefon do tej samej sieci Wi-Fi. Zeskanuj QR z TV lub otwórz `/play` pod adresem IPv4 laptopa i wpisz kod pokoju. Jeżeli telefon nie otwiera strony, sprawdź adres, izolację urządzeń w sieci gościnnej oraz zgodę Zapory Windows na połączenia przychodzące dla Node.js w sieci prywatnej.
4. Wpisz imię lub pseudonim i dołącz. Otwórz **Ustawienia uczestnika → Pokaż kod odzyskiwania → Skopiuj kod**. Sprawdź listy na TV i w panelu. Zamknięcie rejestracji usuwa QR z TV. Nowe pokoje mają sześciocyfrowy kod, a nowe kody odzyskiwania mają format `XXXX-XXXX`.
5. Na drugim telefonie lub w osobnym profilu otwórz ten sam pokój i wybierz **Mam kod odzyskiwania**. Po przeniesieniu pojawi się nowy kod. Poprzednia sesja straci uprawnienia od razu, a jej ekran pokaże komunikat po synchronizacji.

Po zmianie `.env.local` uruchom Vite ponownie. Samo `npm.cmd run dev` wystarcza do otwarcia widoków na laptopie. QR pojawia się przy otwartej rejestracji i tylko wtedy, gdy adres aplikacji wskazuje host inny niż adres pętli zwrotnej.

## Pierwsza rozgrywka Mniejszości

1. Zarejestruj 12–15 uczestników, najlepiej 14. Na własne głosy użyj oddzielnego profilu `/play`. W `/admin` otwórz bieżący turniej, kliknij **Rozpocznij turniej**, a następnie **Mniejszość**.
2. Przed startem zapisz liczbę rund i czasy. Domyślne wartości to 5 rund, 20 s wprowadzenia, 180 s wspólnych rozmów i głosowania, 15 s wyników rundy i 30 s końcowej klasyfikacji. Indywidualne wybory kolorów pozostają tajne także po rozliczeniu i w historii.
3. Kliknij **Rozpocznij Mniejszość** albo **Rozpocznij z rundą próbną**. Głos można zatwierdzić od początku rundy. Serwer rozlicza komplet, także po 00:00. Próba przechodzi do rundy właściwej bez naliczenia punktów.
4. Po ostatnim wyniku rundy serwer księguje ranking, prezentuje wyniki konkurencji i wraca do lobby. TV przełącza się wtedy na ranking generalny. Kolejną konkurencję wybiera administrator. **Zakończ turniej** pokazuje finał z podium.
5. Jeśli potrzebujesz ingerencji, użyj **Pauza**, **Wznów**, **Dodaj 30 sekund** lub **Pomiń fazę** prezentacji albo negocjacji. W opcjach zaawansowanych można wymusić zamknięcie decyzji po potwierdzeniu i podaniu powodu. Wcześniejsze rozliczenie wymaga co najmniej jednej ujawnionej rundy właściwej. Tryb ręczny nadal pozwala sterować fazami administracyjnie.

Ranking generalny pojawia się na telefonie i TV w lobby oraz w finale. W trakcie gry telefon pokazuje jej fazę, rundę, decyzję i wyniki. Po rozliczeniu pokazuje klasyfikację gry, a po powrocie do lobby aktualizuje pasek postępu i ranking. W tabelach telefonu etykieta **Ty** wyróżnia własny wiersz.

## Interaktywny turniej testowy z botami

1. Po potwierdzeniu zgodności migracji poleceniem `npm.cmd run db:status` uruchom aplikację i wejdź do `/admin`. Otwórz bieżący turniej testowy lub utwórz nowy. Nowy pokój ma otwartą rejestrację i 13 botów.
2. Otwórz `/display` przyciskiem **Otwórz ekran TV** i połącz ekran. W osobnym profilu przeglądarki otwórz `/play`, wpisz sześciocyfrowy kod pokoju i dołącz. Możesz też zeskanować QR przy skonfigurowanym adresie sieci lokalnej. Oznaczenie **Turniej testowy** pojawi się na trzech widokach.
3. Dla składu 14 osób po prostu dołącz do 13 botów. Dla składu 12 osób usuń dwa boty. W panelu **Boty** możesz dodać wskazaną liczbę botów lub użyć **Uzupełnij do 12**, **13**, **14** albo **15**. Limit 15 obejmuje graczy i boty. Zmiany składu wykonujesz między konkurencjami.
4. Domyślnie boty losują kolory. Aby ustawić rozkład, rozwiń **Scenariusz głosów botów** i wpisz liczebności czerwonych, niebieskich i zielonych. Ich suma musi odpowiadać liczbie aktywnych botów. Scenariusz obowiązuje w kolejnych rundach do zmiany i możesz go zmienić przed otwarciem głosowania. Twój głos z `/play` jest doliczany osobno.
5. Po wybraniu Mniejszości rozwiń **Opcje zaawansowane** i kliknij **Ustaw szybki test**, aby skrócić czasy. Rozpocznij konkurencję i zamknij kartę `/admin`. Graj na `/play`, obserwując TV. Supabase Cron wykonuje kolejkę botów i przejścia faz z bazy. Głosy botów są planowane 1–5 s po otwarciu, a wykonanie przypada na następny przebieg zadania. Pauza wstrzymuje obie kolejki.
6. **Resetuj turniej testowy** archiwizuje stary pokój i otwiera nowy z 13 botami. W nowym pokoju ponownie połącz TV i dołącz jako gracz. Możesz użyć tego samego profilu uczestnika, więc aplikacja wykorzysta istniejącą sesję Auth. Same boty nie tworzą kont Supabase.

## Targ V2 z 13 botami

1. Uruchom aplikację poleceniem `npm.cmd run dev`. W `/admin` utwórz turniej testowy, połącz `/display` i dołącz z osobnego profilu przez `/play`. Uruchom turniej, a następnie wybierz **Targ**.
2. W **Opcjach zaawansowanych** wybierz **Ustaw szybki test**. Strategia domyślna używa różnych cen i zdolności. **Stałe ceny 5,00 zł** pozwalają sprawdzić nagrodę jako zwycięzca, gdy przez pięć rund zatwierdzasz po 4,90 zł. Zapisz ustawienia, a następnie rozpocznij Targ samodzielnie lub z próbą.
3. Wypróbuj **ZMIANĘ** w negocjacjach albo **SEKRET** przy zatwierdzeniu obu cen. Potwierdź oba pola, także po 00:00. Gdy runda się rozliczy, sprawdź jawne rynki i utajniony rynek na TV. W fazie nagrody wybierz osobę albo świadomie zrezygnuj, jeśli wygrałeś.
4. W prawym górnym rogu `/display` kliknij ikonę głośnika i **Włącz dźwięk**. W menu są suwaki głośności głównej, muzyki, efektów i fanfar oraz osobne przełączniki muzyki i efektów. Zamknij menu i zatwierdź ZMIANĘ z telefonu podczas negocjacji. TV podświetli oba rynki i odtworzy efekt. Po odświeżeniu TV kliknij **Włącz dźwięk** ponownie. Przeglądarka zachowa ustawienia miksu.
5. W fazie cen sprawdź licznik, pasek postępu oraz nazwiska oczekujących. Po wynikach rundy przejdź do kolejnej i potwierdź, że telefon pokazuje aktualne rynki. Szczegóły wcześniej utajnionych rynków pojawiają się w finale.

Źródła nagrań, licencje i mapę efektów zawiera [raport etapu 9](docs/STAGE9_REPORT.md).

## Dyktator z 13 botami

1. Uruchom `npm.cmd run dev`. W `/admin` utwórz turniej testowy, otwórz ekran TV i dołącz w osobnym profilu przez `/play`. Rozpocznij turniej i wybierz **Dyktator**.
2. W sekcji **Ustawienia testera** wybierz swoją nazwę w polu **Uczestnik testowy**. Jeśli w pokoju jest jeden człowiek, panel wybierze go automatycznie. Ustaw **Rolę testera** i opcjonalnie **Pierwszy Lider** w polu **Pozycja w kolejce Liderów**. Kliknij **Zapisz ustawienia**. Zwykły Faszysta jest dostępny od 14 aktywnych uczestników. W **Ustawieniach zaawansowanych** można zmienić wariant Detektywa, a **Opcje zaawansowane → Ustaw szybki test** skraca timery.
3. Kliknij **Rozpocznij Dyktatora**. W testowym pokoju użyj **Pomiń fazę** w trakcie zasad, poznawania roli, negocjacji lub prezentacji wyniku. Kliknięcie zapisuje powód „Test rozgrywki”. Obowiązkowe decyzje pozostają po stronie uczestników, a awaryjne zamknięcie głosowania ma osobną kontrolkę i wymaga uzasadnienia.
4. Na telefonie otwórz **Twoja rola**. Jako Lider możesz wybrać **Nominuj i rozpocznij głosowanie**. Włącz dźwięk ikoną głośnika na TV. Jako Detektyw użyj **Sprawdź uczestnika**, a potem odczytaj wyniki w **Moich śledztwach**. Po ujawnieniu Dyktatora porównaj role, karty i działania zdolności. W panelu użyj **Zakończ podsumowanie**, aby pokazać klasyfikację i wrócić do lobby. [Raport etapu 5.3](docs/STAGE5_3_REPORT.md)

## Środkowy Wyścig z 13 botami

1. Uruchom `npm.cmd run dev`, utwórz nowy pokój testowy w `/admin`, otwórz TV i dołącz w osobnym profilu przez `/play`. Uzupełnij skład do 14 osób i rozpocznij turniej.
2. Wybierz **Środkowy Wyścig**. Opcjonalnie skróć czasy przez **Ustaw szybki test**. Kliknij **Rozpocznij Środkowy Wyścig**. TV pokazuje zasady, a telefon od razu wyświetla sojusznika i karty. **Zakończ prezentację zasad** uruchamia pierwszą rundę bez czekania.
3. Od startu każdej rundy można rozmawiać albo od razu wybrać kartę, kierunek, ewentualny cel i kliknąć **Zatwierdź ruch**. Komplet decyzji od razu uruchamia animację. Przy 00:00 niezapisane decyzje są nadal możliwe.
4. Po sześciu rundach TV pokazuje końcowy tor, klasyfikację z sojusznikami i **Co za wyścig!**. Trwałe podsumowanie mieści klasyfikację i wszystkie trzy ciekawostki na jednym ekranie. Telefon udostępnia **Historię ruchów**. **Zakończ podsumowanie** uruchamia prezentację punktów rankingowych i powrót do lobby. Poprzednie rozgrywki pozostają w **Historii konkurencji**. [Raport etapu 8](docs/STAGE8_REPORT.md)

## Bunt na Statku z 13 botami

1. Uruchom `npm.cmd run dev`. W `/admin` utwórz pokój testowy, otwórz ekran TV i dołącz z osobnego profilu przez `/play`. Uzupełnij skład do 14 osób.
2. Rozpocznij turniej i wybierz **Bunt na Statku**. W **Ustawieniach testera** możesz wskazać uczestnika i rundę, w której ma zostać kapitanem. **Ustaw szybki test** skraca fazy.
3. Rozegraj pięć rund. Jako kapitan wybierz wyprawę. Jako marynarz wybierz statek, a po wypłynięciu wykorzystaj kartę buntu albo pozostań lojalny. TV ujawnia załogi po rekrutacji i decyzje buntu dopiero w rozstrzygnięciu.
4. W trwającej grze otwórz **Skład załogi**, aby sprawdzić nicki i kapitana. W finale otwórz **Historię rund** na telefonie. W panelu użyj **Zakończ podsumowanie**, aby pokazać punkty rankingowe i wrócić do lobby. [Raport etapu 7](docs/STAGE7_REPORT.md) · [Raport etapu 8](docs/STAGE8_REPORT.md)

## Symulator i mały turniej ręczny

Symulator korzysta z osobnego PostgreSQL w pamięci i wykonuje migracje SQL z pominięciem rejestracji Supabase Cron. Symuluje odrębne sesje, wysyła głosy przez ten sam SQL, rozgrywa pięć rund i porównuje klasyfikację z oczekiwanym wynikiem. Nie wymaga pliku `.env.local`.

```powershell
npm.cmd run simulate -- --players=14 --scenario=mixed --seed=25 --trial
npm.cmd run simulate -- --players=3 --scenario=single
npm.cmd run simulate:market -- --players=14 --scenario=mixed --seed=25 --ability=secret --trial
npm.cmd run simulate:market -- --players=14 --scenario=high --seed=25 --ability=change
npm.cmd run simulate:dictator -- --runs=1000 --seed=25
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5 --profile=cautious
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.2 --agent-cap=legacy
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.2 --agent-cap=round
node scripts/simulate-race.ts
node scripts/simulate-mutiny.ts
```

Symulacja balansu wyścigu i porównanie Agenta używają modeli strategii z powtarzalnym ziarnem. Weryfikacja rzeczywistej logiki SQL jest osobno w testach oraz próbach live.

Scenariusze to `mixed`, `balanced`, `single`, `unanimous` i `random`. `--seed` pozwala powtórzyć losowe wybory. `--trial` dodaje próbę przed pięcioma właściwymi rundami. Symulator obsługuje od 2 do 15 fikcyjnych sesji.

Aby rozegrać ręcznie turniej z 2–11 osobami, użyj odrębnej lokalnej instancji Supabase z migracjami, własnym kontem testowym i osobną publiczną konfiguracją aplikacji. Tylko w SQL Editor tej instancji uruchom:

```sql
update game25_private.engine_settings set allow_small_games = true where singleton;
```

Właściwy projekt stosuje domyślne `false`. Przełącznik jest dostępny wyłącznie w bazie, a symulator pracuje poza aplikacją.

## Stan i uprawnienia

- Administrator zarządza własnymi turniejami. Reset lub ręczne dodanie tworzą osobny jednorazowy kod dla wskazanego gracza. Prywatne kody wydane graczom są dostępne wyłącznie bieżącej sesji i są przechowywane w bazie w postaci skrótu.
- Przywrócenie i dołączenie wymagają wolnego miejsca w limicie 15 aktywnych uczestników. Wycofanie zachowuje identyfikator i historię wpisu. Przy mniej niż 12 aktywnych graczach panel ostrzega przed rozpoczęciem.
- Realtime powiadamia trzy widoki o zmianie. Widoki pobierają aktualną projekcję po odzyskaniu sieci i powrocie do karty. Niezależnie od powiadomień odczyt turnieju odbywa się co 15 sekund, a stanu gry co 3 sekundy. Po 65 sekundach bez potwierdzenia obecności serwer uznaje uczestnika za rozłączonego.
- Ranking uwzględnia wyłącznie oficjalnie rozliczone konkurencje. Jednostki całkowite zachowują dokładne wartości i remisy dla 12–15 osób. W razie jednej sklasyfikowanej osoby przyznano by 0 punktów. Wycofanie zachowuje dorobek, a nowszy uczestnik zaczyna od zera.
- Po awarii automat wykonuje najwyżej jedno przejście dla pokoju w danym przebiegu. Jeżeli negocjacje są co najmniej 30 sekund po terminie, automat je wstrzymuje. Przycisk **Wznów** uruchamia pełny czas tej fazy. Oczekiwanie przy 00:00 w głosowaniu, cenach lub przy wyborze nagrody zachowuje decyzje i nie wstrzymuje fazy.
- W `/admin` po rozwinięciu **Opcje zaawansowane turnieju** widać stan połączenia, ostatni poprawny przebieg, liczbę połączonych i rozłączonych graczy, fazę, termin oraz ostatni kod błędu automatyzacji danego pokoju.
- **Archiwum i czyszczenie** pokazuje podgląd niebieżących pokoi testowych oraz zamkniętych, pustych i nieużywanych poczekalni właściwych. Zaznaczenie i osobne potwierdzenie trwale usuwa dane wybranych pokoi. Serwer odrzuca zmianę stanu od czasu podglądu i chroni turnieje właściwe, które już rozpoczęto.

## Sprawdzanie projektu

| Polecenie w PowerShell | Działanie |
| --- | --- |
| `npm.cmd run lint` | Analiza kodu w ESLint |
| `npm.cmd run typecheck` | Sprawdzenie typów TypeScript |
| `npm.cmd test` | Vitest i wykonanie migracji wraz z testami RPC oraz RLS na lokalnym PostgreSQL w PGlite |
| `npm.cmd run build` | Sprawdzenie typów i kompilacja do `dist/` |
| `npm.cmd run check` | Lint, testy Vitest i kompilacja |

Testy lokalne nie wymagają zdalnych zapisów. Testy SQL używają lokalnych ról PostgreSQL odpowiadających sesjom Auth. Domyślne testy Playwright uruchamiają osobny serwer na porcie 4173 i sprawdzają też zachowanie interfejsu bez konfiguracji Supabase.

Scenariusze utraty sieci, awarii rozliczenia i weryfikacji zdalnej opisuje [raport odporności](docs/RESILIENCE_REPORT.md).
Wyniki pełnych prób na rzeczywistym Supabase i pomiary faz zawiera [raport weryfikacji zdalnej](docs/LIVE_VERIFICATION_REPORT.md).
Wspólną politykę timerów, zasady Targu V2, dźwięk TV i weryfikację etapu 4 opisuje [raport etapu 4](docs/STAGE4_REPORT.md).

```powershell
npm.cmd exec -- playwright install chromium --only-shell
npm.cmd run test:e2e
```

Scenariusze trzech widoków z lokalnym PostgreSQL używają izolowanego transportu testowego. Obejmują również pełną Mniejszość z jednym graczem i 11 lub 13 botami.

```powershell
$env:GAME25_LOCAL_ENGINE_E2E = '1'
npm.cmd run test:e2e
Remove-Item Env:GAME25_LOCAL_ENGINE_E2E
```

### Supabase live na tym samym komputerze

1. W projekcie `game25-dev` przejdź do **Authentication → Users → Add user → Create user**. Utwórz osobne konto z adresem e-mail i silnym hasłem. Zaznacz **Auto Confirm User** i skopiuj jego **User UID**. W **SQL Editor** nadaj uprawnienie administratora GAME25, podstawiając ten UID.

   ```sql
   insert into game25_private.admins (user_id)
   select id from auth.users
   where id = '00000000-0000-0000-0000-000000000000'::uuid
     and not coalesce(is_anonymous, false)
   on conflict do nothing;
   ```

2. W `.env.local` ustaw publiczny adres `https://piuiewafydqazztrvtgt.supabase.co` i klucz `VITE_SUPABASE_PUBLISHABLE_KEY` typu `sb_publishable_`. Projekt deweloperski musi pozwalać na logowanie e-mailem i anonimowe sesje testowe. Suite używa adresu `http://127.0.0.1:4173`, więc `VITE_APP_BASE_URL` jest zbędne. Playwright wykonuje żądania Auth, REST i Realtime do zdalnego projektu. Interaktywne CAPTCHA wymaga osobnego sposobu autoryzacji sesji testowej. [Konfiguracja Supabase Auth](https://supabase.com/docs/guides/auth/general-configuration)

3. Uruchom w PowerShellu. Dane konta pozostają w procesie. Opcjonalny plik poza repozytorium przechowuje wyłącznie zaszyfrowane tokeny gości, aby można było ponowić próbę bez nowych rejestracji.

```powershell
$game25Credential = Get-Credential -Message 'Konto testowe GAME25'
try {
  $env:GAME25_TEST_ADMIN_EMAIL = $game25Credential.UserName
  $env:GAME25_TEST_ADMIN_PASSWORD = $game25Credential.GetNetworkCredential().Password
  $env:GAME25_LIVE_TESTS = '1'
  $env:GAME25_LIVE_SESSIONS_FILE = Join-Path $env:LOCALAPPDATA 'game25-live-guest-sessions.bin'
  npm.cmd run test:e2e -- --workers 1
} finally {
  Remove-Item Env:GAME25_TEST_ADMIN_PASSWORD,Env:GAME25_TEST_ADMIN_EMAIL,Env:GAME25_LIVE_TESTS,Env:GAME25_LIVE_SESSIONS_FILE -ErrorAction SilentlyContinue
}
```

Jeśli Codex ma przeprowadzić próbę z bieżącego konta Windows, wykonaj `Get-Credential -Message 'Konto testowe GAME25' | Export-Clixml (Join-Path $env:LOCALAPPDATA 'game25-live-credentials.xml')`. PowerShell szyfruje hasło dla bieżącego użytkownika i komputera. Zachowaj plik poza repozytorium.

Aby wykonać tylko dwie pełne próby Środkowego Wyścigu, w powyższym bloku użyj `npm.cmd run test:e2e -- --workers 1 --grep 'etap 6'`.

Przy pustej puli testy live zakładają 16 sesji gości. Te same sesje służą przez pięć rund, drugi pokój z 13 botami, sprawdzenie uprawnień i pomiar obecności. Testy są sekwencyjne. Domyślny limit anonimowych rejestracji to 30 na godzinę z jednego adresu IP. [Limity Supabase Auth](https://supabase.com/docs/guides/auth/rate-limits) · [Limity Realtime](https://supabase.com/docs/guides/realtime/limits)

### Audyt pełnego turnieju

Symulacje wykonasz lokalnie poleceniem `node scripts/audit/report.ts 20261219 6000 3000`. Wyniki i wykresy trafiają do `docs/audit/`.

Do trzech pełnych prób na rzeczywistym Supabase użyj bloku PowerShell z logowaniem powyżej, zamieniając `GAME25_LIVE_TESTS` na `GAME25_AUDIT_LIVE` także w poleceniu czyszczącym środowisko. Zachowaj `--workers 1`, aby próby ponownie użyły tych samych sesji. Testy używają lokalnego frontendu i pokojów testowych w `game25-dev`. Szczegóły zawiera [raport audytu](docs/FINAL_AUDIT_REPORT.md).

### Oddzielna próba QR i LAN

W bloku PowerShell z logowaniem zamień `GAME25_LIVE_TESTS` na `GAME25_LAN_TESTS` i ustaw `$env:VITE_APP_BASE_URL` na rzeczywisty adres IPv4 laptopa w sieci lokalnej, np. `http://192.168.1.50:5173`. Playwright użyje portu 4173. Próba dekoduje QR i otwiera dołączenie przez adres LAN komputera. Dostęp z fizycznego telefonu sprawdź osobno po zeskanowaniu QR w tej samej sieci Wi‑Fi.

## Struktura

- `src/config/app.ts` zawiera nazwę wyświetlaną w aplikacji i datę turnieju.
- `src/views/`, `src/ui/` i `src/data/` zawierają widoki, wspólne komponenty i klienta Supabase.
- `src/domain/` zawiera typy silnika i turnieju oraz obsługę kodów.
- `supabase/migrations/` zawiera wersjonowany schemat i operacje serwerowe. `supabase/lobby.test.ts` i `supabase/engine.test.ts` sprawdzają SQL oraz projekcje.
- `scripts/simulate-minority.ts` uruchamia lokalny symulator.
- `e2e/` zawiera testy przeglądarkowe, a `docs/` wymagania projektu.
