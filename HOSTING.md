# GAME25 dla 10 osób

Użyj gałęzi `feat/hosting-10-players`. Każdy z 10 graczy dołącza z telefonu. Prowadzący może być jednym z nich, a panel na laptopie oraz TV mają osobne sesje. Potrzebujesz własnej bazy Supabase i projektu Vercel. Telefony mogą korzystać z różnych sieci.

## 1. Baza

W [Supabase](https://supabase.com/dashboard) utwórz nowy, pusty projekt. Wybierz dostępny region w Europie. Sprawdź plan i koszt przed akceptacją. W **Connect** znajdziesz adres w postaci `https://IDENTYFIKATOR.supabase.co`. Skopiuj sam identyfikator projektu.

Na Macu z Node.js 24 lub 26 oraz npm 11 wykonaj poniższe polecenia w nowym katalogu. Zastąp IDENTYFIKATOR własnym identyfikatorem.

```bash
git clone --branch feat/hosting-10-players https://github.com/kvbqq/game-25.git game25-online
cd game25-online
npm ci
npx supabase login
export GAME25_PROJECT_REF=IDENTYFIKATOR
npm run db:status
npm run db:plan
```

Sprawdź, czy widać właściwy projekt. Na pustej bazie powinny czekać 44 migracje od `00100` do `04400`. Jeśli plan się zgadza, wykonaj poniższe polecenia. Potwierdź wdrożenie w terminalu, gdy zapyta o nie CLI.

```bash
npm run db:push
npm run db:plan
```

Drugi plan powinien być pusty. W Supabase włącz **Allow anonymous sign-ins** i tworzenie użytkowników, żeby telefony i TV mogły dołączyć. Pozostaw włączone logowanie e-mailem. W **Authentication → Users → Add user → Create user** utwórz konto prowadzącego z unikalnym hasłem i potwierdzonym adresem. Skopiuj jego UID. W **SQL Editor** zastąp tekst TWOJ_UID tym identyfikatorem.

```sql
insert into game25_private.admins (user_id)
select id from auth.users
where id = 'TWOJ_UID'::uuid and not coalesce(is_anonymous, false)
  and email_confirmed_at is not null
on conflict do nothing returning user_id;

select jobname, schedule, active from cron.job where jobname = 'game25-automation';
select now() - last_tick_at as od_ostatniego_wywolania from game25_private.automation_health;
```

Przy pierwszym dodaniu administratora sprawdź zwrócony UID. Automat powinien działać co 2 sekundy, a ostatnie wywołanie powinno być świeże. Jeżeli automat nie działa, sprawdź **Integrations → Cron** przed turniejem.

## 2. Aplikacja

W tym samym katalogu uruchom poniższe polecenia. Wybierz własne konto i nowy projekt Vercel. Przy pytaniu o folder pozostaw bieżący katalog. Aplikacja używa Vite, polecenia `npm run build` i katalogu `dist`.

```bash
npx vercel login
npx vercel link
npx vercel env add VITE_SUPABASE_URL production
npx vercel env add VITE_SUPABASE_PUBLISHABLE_KEY production
```

W odpowiedzi na pytania CLI podaj pełny URL nowego projektu i jego **Publishable key** z **Settings → API Keys** (`sb_publishable_…`). Wartości `VITE_*` będą widoczne w przeglądarce. Nie używaj tu hasła, klucza serwerowego ani `service_role`. Pozostaw `VITE_APP_BASE_URL` puste. Data domyślnie odpowiada bieżącemu dniu w Polsce. Możesz ją ustawić przez `VITE_TOURNAMENT_DATE` w formacie RRRR-MM-DD.

```bash
npx vercel deploy --prod
```

Zapisz adres produkcyjny. Do publicznego udostępnienia skonfiguruj [Cloudflare Turnstile w Supabase Auth](https://supabase.com/docs/guides/auth/auth-captcha) dla tej domeny. Sekret trafia do Supabase, publiczny klucz witryny do `VITE_TURNSTILE_SITE_KEY` w Vercel. Po zmianie zmiennych ponów wdrożenie. Dostęp do aplikacji sprawdź na telefonie bez zalogowanego konta Vercel.

## Filmy instruktażowe z Vercel Blob

Utwórz publiczny magazyn Blob w Vercel. Każdy, kto zna adres filmu, może go obejrzeć. Ustaw w projekcie publiczny adres magazynu jako `VITE_FILM_BLOB_URL` (np. `https://example.public.blob.vercel-storage.com`) i wdróż aplikację. Gra odczytuje pliki bez tokenu zapisu. W bazie muszą być wykonane migracje 04300 i 04400.

W panelu Vercel otwórz magazyn, wybierz **Upload** i dodaj oryginalne MP4 do katalogu głównego. Zachowaj dokładną pisownię nazw.

| Konkurencja | Plik |
| --- | --- |
| Mniejszość | `minority.mp4` |
| Targ | `market.mp4` |
| Dyktator | `dictator.mp4` |
| Środkowy Wyścig | `race.mp4` |
| Bunt na Statku | `mutiny.mp4` |

W pokoju na `/admin` kliknij **Wczytaj filmy z Vercela**. Panel sprawdzi metadane w przeglądarce i zapisze w katalogu Supabase nazwy oraz czasy od 1 sekundy do godziny. Katalog jest wspólny dla wszystkich pokojów. Nieudana próba odczytu nie usuwa wcześniejszego wpisu. Sprawdź każdy film na urządzeniu TV i zaznacz **Pokazuj filmy przed konkurencjami**. W trybie automatycznym po zakończeniu lub pominięciu filmu gra czeka na omówienie zasad. Plików nie trzeba dodawać do Git ani ponawiać wdrożenia po ich wgraniu.

## 3. Rozgrywka

1. Wejdź na `/admin`, zaloguj się i wybierz **Utwórz turniej** w sekcji turnieju właściwego. Pokój testowy dodaje boty.
2. Otwórz rejestrację i **Otwórz ekran TV**. Graczom daj kod QR lub adres `/play` oraz kod pokoju. Link TV zawiera osobny token dostępu i jest przeznaczony dla prowadzącego.
3. Po dołączeniu 10 osób sprawdź liczbę aktywnych online i wybierz **Rozpocznij turniej**. Rejestracja zostanie zamknięta. Gra obsługuje też 11–15 osób.
4. Wybierz grę. Omów zasady, po czym kliknij **Rozpocznij rozgrywkę**. W nowej bazie nie ma filmów instruktażowych. Aplikacja potrafi działać bez nich.

## Zasady przy 10 osobach

| Gra | Wariant dla 10 osób |
| --- | --- |
| Mniejszość | Przy komplecie głosów jedyna najmniejsza grupa licząca 1, 2 lub 3 osoby dostaje odpowiednio 3, 2 lub 1 pkt na osobę. |
| Targ | Każdy otrzymuje inną parę owoców. Cztery rynki mają po 3 sprzedawców, dwa po 4. |
| Dyktator | 3 Demokratów, Detektyw, Lekarz, 2 Polityków, Dyktator, Agent i Szaleniec. Spośród 8 głosujących wystarczą 4 głosy za. |
| Środkowy Wyścig | Po 6 rundach punkty za miejsca wynoszą 0, 1, 3, 6, 10, 10, 6, 3, 1, 0. Remisy dają średnią. Dochodzą punkty sojusznika. |
| Bunt na Statku | 5 rund po 3 kapitanów. Pięć osób dowodzi dwa razy, pięć raz. |

Przy 11 osobach Targ ma dwa rynki po 3 osoby i cztery po 4. Wyścig przyznaje 0, 1, 2, 4, 7, 10, 7, 4, 2, 1, 0. Dla 12–15 osób pozostają wcześniejsze reguły. Punktację turniejową rozlicza serwer. Po zakończeniu konkurencji zamknij podsumowanie, żeby wrócić do lobby.
