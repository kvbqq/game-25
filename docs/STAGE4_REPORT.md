# GAME25 | Raport etapu 4

Raport opisuje stan po etapie 4. Aktualny układ Targu i sposób obsługi dźwięku po etapie 4.1 opisują [projekt interfejsu](UI_DESIGN.md#targ-i-dźwięk) i [instrukcja uruchomienia Targu](../README.md#targ-v2-z-13-botami).

## Wspólny silnik

Prezentacje i negocjacje kończą się według terminu serwera. Komplet decyzji może zamknąć głosowanie Mniejszości i ustalanie cen Targu przed końcem odliczania. Przy brakujących decyzjach gra czeka po dojściu do zera, zachowuje wcześniejsze zapisy i pozwala przesłać brakującą decyzję po powrocie do połączenia. Telewizor pokazuje gotowość poszczególnych uczestników. Próg 30 sekund nadal dotyczy opóźnionego automatu w negocjacjach. W opcjach zaawansowanych można zamknąć niepełną rundę po potwierdzeniu i podaniu powodu.

## Targ V2

- Losowanie przydziela każdemu uczestnikowi dwa owoce, z unikalnymi parami i zbalansowanymi rynkami dla 12–15 osób. W składzie 14-osobowym osiem osób trafia na jeden rynek czteroosobowy i jeden pięcioosobowy, a pozostałe sześć na dwa rynki pięcioosobowe.
- Gracz zatwierdza obie ceny jednocześnie, wraz z ewentualnym SEKRETEM. Ceny mają krok 0,10 zł. Serwer liczy dokładne udziały całkowitoliczbowo, wykorzystując wspólny mianownik 360 360 i zaokrąglając kwoty do groszy przy wyświetlaniu. Wartość rynku uwzględnia wszystkich przypisanych sprzedawców. Przy awaryjnym zamknięciu do wyłonienia najniższej ceny liczą się rzeczywiście złożone oferty.
- SEKRET ukrywa wybrany rynek i autora do pełnego ujawnienia. Serwer do tego czasu ukrywa też zarobki z tego rynku i klasyfikację mogącą je ujawnić. ZMIANA aktualizuje listy sprzedawców przed terminem negocjacji. Historia zachowuje składy z rozliczanej rundy. Obie zdolności korzystają ze wspólnego limitu jednego użycia. Próba ma własny limit i rozliczenie.
- Zwycięzca zachowuje 10 punktów, a nagroda podnosi wynik odbiorcy do 10 punktów przy dotychczasowym miejscu i zarobkach. W remisie na pierwszym miejscu zwycięzcy otrzymują po 10 punktów i mogą przyznać jedną nagrodę jednomyślną decyzją. Przy braku uprawnionego odbiorcy gra pomija wybór. W pozostałych przypadkach system czeka na świadomą decyzję każdego zwycięzcy. Księgowanie następuje raz.
- Telefon pokazuje własne owoce, ceny i zdolność. TV pokazuje statusy gotowości, sześć rynków w układzie 3 × 2, ogłoszenie nagrody i dwukolumnową klasyfikację. Dłuższe listy dzielą się na automatycznie przełączane strony.

## Przyjęte decyzje

- Szybki profil używa skróconych czasów prezentacji. Domyślna konfiguracja zawiera pięć rund i czasy ze specyfikacji. W zaawansowanej konfiguracji testowej można wybrać strategie mieszane lub ceny botów 5,00 zł.
- Przy wcześniejszym zakończeniu Targu po rozliczonej rundzie gra przechodzi przez klasyfikację oraz wybór nagrody. Awaryjne zamykanie niekompletnej rundy dotyczy cen. Wymaganą decyzję o nagrodzie można podjąć po odzyskaniu sesji.
- Dźwięki są prostymi efektami Web Audio dostępnymi na TV. Przeglądarka wymaga gestu po otwarciu widoku. Ujawnienie nagrody ma własny efekt i osobną prezentację. Zdarzenia identyfikuje faza, runda lub identyfikator publicznej zmiany.

## Przykład symulacji

```powershell
npm.cmd run simulate:market -- --players=14 --scenario=mixed --seed=25 --ability=secret --trial
npm.cmd run simulate:market -- --players=14 --scenario=high --seed=25 --ability=change
```

W wariancie mieszanym z rundą próbną wygrał Bot 06 z 30,35 zł. Bot 07 znalazł się na dzielonym 12. miejscu, miał 0,00 zł i standardowo 0,77 pkt w rankingu. Nagroda podniosła jego wynik do 10 pkt. W trakcie pięciu rund wystąpiły między innymi SEKRETY na rynku jabłek, ceny zerowe na rynku bananów i arbuzów oraz ZMIANY z winogron na truskawki i arbuzy. W wariancie wysokich cen gracz wygrał z 245,00 zł, przeszedł w drugiej rundzie z truskawek na jabłka i nagrodził gracza z 14. miejsca. Klasyfikacja zarobków zachowała dotychczasowe miejsca, a obaj otrzymali po 10 pkt do rankingu generalnego.

Powtórzenie scenariusza mieszanego z tym samym ziarnem dało identyczny wynik. Uruchomiono też symulacje Targu dla 12 i 15 uczestników oraz symulator Mniejszości dla 14 osób z próbą. Scenariusz 15-osobowy zakończył się świadomą rezygnacją z nagrody.

## Testy lokalne

| Zestaw | Wynik i zakres |
|---|---|
| `npm.cmd run check` i `npm.cmd run typecheck` | 60 testów Vitest, ESLint, TypeScript i build Vite. SQL wykonano w PGlite. |
| Playwright, podstawowe widoki | 6 scenariuszy, w tym wąski widok telefonu, obsługa braku konfiguracji i odczyt zawartości wygenerowanego QR. |
| Playwright, izolowany silnik | 8 scenariuszy regresji trzech widoków i automatu. W Targu sprawdzono kontrolki ceny, sześć rynków na TV w 1280 × 720 i 1920 × 1080 oraz wywołania Web Audio. Zatwierdzenie SEKRETU i ponowne otwarcie widoku nie odtworzyły dźwięku. Po publicznym ujawnieniu dźwięk został odtworzony. Po rozłączeniu i powrocie TV nie odtworzył sygnału minionej fazy. |
| Testy SQL Targu | Składy 12–15 osób, zero i granice cen, rynki z jednym i zerem sprzedawców, dokładne ułamki, wyścigi żądań, ZMIANA w ostatniej sekundzie i po terminie, SEKRET na własnym i cudzym rynku, historia, próba, anulowanie, awaryjne zamknięcie i nagroda. Przypadki obejmują równoczesne rozliczenie, świadomą rezygnację i remis na pierwszym miejscu. |

W testach SQL zasymulowano wielogodzinne przekroczenie terminu przy 0 i 13 decyzjach oraz w trakcie wyboru nagrody. Wysłanie kompletu kończyło fazę, a już zatwierdzone decyzje i spóźnione żądania do zamkniętej rundy były sprawdzane przez serwer.

## Testy live na game25-dev

Playwright używał lokalnego frontendu i rzeczywistych usług Supabase Auth, PostgREST, Realtime i Cron. Wszystkie turnieje utworzono przez tryb testowy. Runner ponownie użył 16 z 16 zapisanych sesji. Utworzono 0 nowych kont anonimowych.

| Próba | Potwierdzony wynik |
|---|---|
| Regresja Mniejszości | 5 testów. Dwie pełne pięciorundowe gry w składach 14 i 1 + 13, odłączenia, ponowienia, ochrona dostępu, odświeżanie trzech widoków, ranking oraz 14 równoległych kanałów Realtime. Liczba chwilowo brakujących głosów w pięciu rundach wynosiła kolejno 0, 1, 3, 9 i 14. Każda runda została rozliczona po komplecie. |
| Mniejszość → Targ, 14 sesji Auth | Mniejszość z jedną skonfigurowaną rundą i pięć rund Targu. W Targu jedna decyzja z telefonu i pozostałe równolegle przez RPC. Sprawdzono zamknięcie panelu administratora, utratę odpowiedzi HTTP po zapisie cen i ZMIANY, tajność SEKRETU w publicznym API, nagrodę po terminie i sumę punktów obu gier. Pierwszy ukończony przebieg dał zwycięzcy 245,00 zł. |
| Targ → Mniejszość, 1 gracz i 13 botów | Pięć pełnych rund Targu i jedna skonfigurowana runda Mniejszości. Gracz wybrał nagrodę po terminie. W obu kolejnościach nagroda podniosła wynik osoby z 14. miejsca z 0 do 10 pkt, a turniej wrócił do lobby. Dla każdej rozgrywki Targu baza zawierała pięć rozliczonych rund i 14 wpisów w księdze punktów. |
| Powtórzenie Mniejszość → Targ, 14 sesji Auth | Awaria wysyłki przed zapisem i ponowienie z utratą odpowiedzi po zapisie. W drugiej rundzie serwer czekał dodatkowe 125 s przy 13 z 14 decyzji i liczniku `00:00`. W trakcie wyboru nagrody odłączono zwycięzcę, przeniesiono jego uczestnika na zapasową sesję Auth i potwierdzono odmowę dostępu starej sesji. Zwycięzca przyznał nagrodę z nowego widoku `/play`. Test przeszedł w 4,8 min. |

W zmierzonej Mniejszości od terminu negocjacji do otwarcia głosowania mijało 1,063–1,146 s. Przy szybkim komplecie ujawnienie nastąpiło około 10,96 s przed terminem głosowania. W ostatniej rundzie, w której cała grupa przerwała wysyłanie, ujawnienie nastąpiło 3,53 s po terminie i dopiero po oddaniu brakujących głosów. Największa różnica w jednoczesnym odczycie trzech liczników wyniosła 1 s. Głos w ostatniej sekundzie wysłano około 624 ms przed terminem.

## Poprawki podczas weryfikacji

- Dostosowano testy Mniejszości do oczekiwania na brakujące głosy oraz jawnych statusów gotowości na TV. Dodano sprawdzenie pełnego zapisu po ponowieniu.
- Pierwszy test live Targu dotarł do nagrody i przekroczył limit czasu na odszukaniu listy wyboru. Użyto jawnej nazwy dostępności i dopasowania po roli pola. Obie kolejności gier przeszły w powtórzeniu. Przerwany pokój testowy zamknięto z zachowaniem historii i z zerową liczbą zapisów w księdze Targu.
- Zegar wyświetla dwucyfrową liczbę minut. Przypadek odtwarzający dawny format po zmianie zegara otrzymał aktualne oczekiwanie. Poprawiono też typ dla testowego odczytu wywołań Web Audio.
- Po wykonaniu lokalnych scenariuszy Playwright czekał na zamknięcie swoich procesów Vite w środowisku testowym Windows. Zakończono wyłącznie procesy uruchomione przez te testy. Playwright zwrócił kod 0 i potwierdził 6 oraz 8 zaliczonych scenariuszy.

## Migracje

Zastosowano wyłącznie wersje `20261203001500`–`20261203001900`. Obejmują dane i rozliczenia Targu, decyzje, boty i automat, wspólną politykę timerów oraz projekcje trzech widoków. Historia lokalna i zdalna zawierają 19 odpowiadających sobie wpisów. Po wdrożeniu `db:plan` zwrócił komunikat `Remote database is up to date.`

Odczyt Cron potwierdził aktywne zadanie `game25-automation` co 2 s. Pięć kolejnych sprawdzonych wykonań miało stan `succeeded`, a wiek sygnału ostatniego przebiegu wynosił 2,19 s. Pełne rozgrywki po zamknięciu administratora potwierdziły pracę na rzeczywistym API. Zachowano właściwe turnieje i zastosowane pliki historyczne.

## Zmienione obszary projektu

| Obszar | Pliki |
|---|---|
| Reguły i serwer | `supabase/migrations/20261203001500_*`–`20261203001900_*`, `src/domain/engine.ts`, `src/domain/market.ts`, `src/data/lobby-api.ts` |
| Trzy widoki i dźwięk | `src/views/EngineAdmin.tsx`, `src/views/PlayView.tsx`, `src/views/DisplayView.tsx`, `src/views/MarketControls.tsx`, `src/ui/GameClock.tsx`, `src/ui/TournamentGame.tsx`, `src/ui/MarketPresentation.tsx`, `src/ui/TvSound.tsx`, `src/domain/sound.ts` i `src/styles.css` |
| Testy i symulator | `supabase/market.test.ts`, `supabase/automation.test.ts`, `supabase/engine.test.ts`, `src/domain/sound.test.ts`, `e2e/local-engine.spec.ts`, `e2e/live.spec.ts`, `playwright.config.ts`, `scripts/simulate-market.ts` i `package.json` |
| Dokumentacja | `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/GAME_DESIGN.md`, `docs/ROADMAP.md`, `docs/TEST_SCENARIOS.md`, `docs/TOURNAMENT.md`, `docs/UI_DESIGN.md` oraz ten raport |

## Próby na fizycznych urządzeniach

Pozostają odsłuch głośności i rozróżnialności sygnałów na docelowym TV, sprawdzenie autoodtwarzania i głośności po HDMI, czytelność z miejsca uczestników oraz obsługa telefonów z Androidem i iOS w rzeczywistej sieci Wi-Fi. Na telefonach trzeba też sprawdzić dotyk suwaka, blokadę ekranu, wznowienie karty i wejście przez QR. Rozdzielczości TV oraz rozłączenie i odświeżenie widoków sprawdzono w Chromium. Szybki profil przeznaczony jest do sprawdzenia przepływu. Przy dłuższych listach standardowe czasy dają więcej czasu na obejrzenie automatycznie przełączanych stron wyników.

## Sprawdzenie ręczne

1. Przy skonfigurowanym `.env.local` uruchom `npm.cmd run dev`. Otwórz `http://localhost:5173/admin`, utwórz turniej testowy i połącz ekran z linku **Otwórz ekran TV**. Dołącz w osobnym profilu przez `/play`, używając kodu pokoju. Domyślny pokój ma 13 botów.
2. Rozpocznij turniej i wybierz **Targ → Opcje zaawansowane → Ustaw szybki test**. Wybierz **Stałe ceny 5,00 zł**, aby przy dwóch cenach 4,90 zł w każdej rundzie sprawdzić nagrodę jako zwycięzca. Zapisz konfigurację i rozpocznij Targ. W strategiach mieszanych boty używają też SEKRETU i ZMIANY.
3. Przetestuj ZMIANĘ w negocjacjach albo SEKRET przy wyborze cen. Zostaw jedną rundę otwartą po dojściu do zera, zatwierdź obie ceny i sprawdź automatyczne ujawnienie. Wybierz nagrodę lub świadomie zatwierdź rezygnację.
4. Na TV rozwiń **Dźwięk TV**, kliknij **Włącz dźwięk** i **Dźwięk testowy**. Przestaw głośność, wybierz **Wycisz** i sprawdź, czy sygnały publiczne odzywają się po ponownym włączeniu. Po odświeżeniu użyj gestu ponownie.

Do prób przez Wi-Fi i QR potrzebny jest adres LAN laptopa w `VITE_APP_BASE_URL` oraz polecenie `npm.cmd run dev -- --host 0.0.0.0 --strictPort`. [Instrukcja uruchomienia](../README.md#uruchomienie-na-windows-i-próba-na-telefonie)
