# GAME25 | Raport etapu 6.1

Środkowy Wyścig rozpoczyna się 30-sekundową prezentacją. TV pokazuje zasady, a telefon równocześnie wyświetla tajnego sojusznika i karty. Po prezentacji pierwsza runda od razu przyjmuje ruchy. Każda runda domyślnie daje 180 s na rozmowy i decyzje. Komplet uruchamia rozliczenie, a przy 00:00 gra nadal przyjmuje brakujące ruchy.

Na TV wszystkie osoby mają własne pasy. Kolor znaczników i stref wynika z punktów za bieżące miejsce, ze wspólnym kolorem przy remisie. Rozliczenie animuje znaczniki równocześnie i przechodzi płynnie między skalami. W końcowej klasyfikacji sojusznik znajduje się pod nickiem, a suma punktów jest wyróżniona. **Na celowniku**, **Niewzruszony** i **Plot twist** korzystają z zapisanych ruchów i serwerowej punktacji, pokazują wszystkich współrekordzistów i trafiają do projekcji dopiero w finale. W trwałym podsumowaniu TV można przełączać klasyfikację i ciekawostki. Telefon zachowuje dostęp do pełnej historii ruchów.

Dla skrócenia prezentacji ustawiłem domyślnie 8 s na rozliczenie rundy, 6 s na końcowy tor, 12 s na klasyfikację ze zwycięzcami i 14 s na ciekawostki. Administrator może zmienić te czasy przed startem i skracać fazy prezentacji podczas gry. Karty, sojusze oraz klasyfikację rozlicza dotychczasowy mechanizm serwera. Wcześniejsze instancje zachowują własne wersje czasu i faz.

## Weryfikacja

- `npm.cmd run check` i `npm.cmd run typecheck` przeszły. Vitest zaliczył 114 testów, w tym składy 12–15, rozliczenie kart, prywatność, starsze instancje, współrekordy i oba warianty zastępcze **Plot twist**. Szczegółowy test TV sprawdził kolory przy remisach, planszę po jednej stronie zera, interpolację znaczników przy zmianie skali i uruchomienie dźwięku przy rozliczeniu.
- Playwright sprawdził TV w 1280 × 720, 1920 × 1080 i 1160 × 650 oraz kontroler przy 360, 390 i 430 px. Finał 15-osobowy mieści się w dwóch kolumnach. Telefon otwiera 90 ruchów z historii po powrocie do lobby. Przeszły też trzy regresje obejmujące TV i dźwięk Targu, wybór pokoju z QR i finał Dyktatora.
- Migracja `20261203003200_race_show.sql` jest w `game25-dev`. Historia zawiera 32 zgodne wersje i pusty dry-run. Przed i bezpośrednio po migracji skrót 56 zapisów z czterech wcześniejszych instancji był identyczny (`557018db380e4b89208af257a6b0ca8e`). Cron działał co 2 s, a pięć ostatnich wywołań miało status `succeeded`.
- Jedna pełna próba live z człowiekiem i 13 botami pokryła sześć rund, 84 zapisane ruchy i 76 komunikatów Realtime odebranych przez TV. W pierwszej rundzie przy 00:00 zapisanych było 13 ruchów botów. Telefon zatwierdził ruch po tym terminie, a gra kontynuowała bez otwartego panelu administratora. Zweryfikowano ciekawostki, przełączanie podsumowania, jednokrotne przyznanie punktów i powrót do lobby. Przebieg od początku pętli rund z czasami testowymi trwał 91,9 s. [Pomiary live](../test-results/stage-6-1-live/live-game25-dev-etap-6-1-·-Środkowy-Wyścig-1-13-botów/srodkowy-wyscig.json)

## Materiały

| Ujęcie | Plik |
| --- | --- |
| Połączona faza początkowa | [Zasady na TV](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/01-zasady-1280.png) |
| Sojusznik i karty | [Telefon 360 px](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/02-telefon-360.png) |
| Kolorowa plansza i gotowość | [Plansza TV](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/03-plansza-kolorowa-1280.png) |
| Nierówny tor po jednej stronie zera | [Skrajny rozkład](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/04-nierowny-tor-1280.png) |
| Rozliczenie równoczesnych ruchów | [Kadr animacji](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/05-animacja-1280.png) |
| Klasyfikacja i sojusznicy pod nickami | [Klasyfikacja](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/07-klasyfikacja-1280.png) |
| Trzy ciekawostki finałowe | [Co za wyścig!](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/08-ciekawostki-1280.png) |
| Maksymalny skład | [15 osób w 1160 × 650](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/06-maksymalny-sklad-1160.png) |
| Ruchy szóstej rundy oraz finał | [Nagranie WebM](../test-results/stage-6-1/local-engine-etap-6-1-poka-21277--i-finał-Środkowego-Wyścigu/09-animacja-i-final.webm) |

## Zmienione pliki i uruchomienie

Logikę faz, projekcji i ciekawostek zawiera migracja `032`. Plansza, podsumowanie i telefon są w `src/ui/RacePresentation.tsx`, `src/views/RaceControls.tsx` i `src/styles.css`. Ustawienia są w `src/views/EngineAdmin.tsx` i `src/domain/race.ts`, a odliczanie w `src/domain/sound.ts`. Weryfikację rozszerzają `supabase/race.test.ts`, testy domenowe oraz scenariusze Playwright w `e2e/`. Opis przebiegu jest również w README i dokumentach wymagań.

Uruchom `npm.cmd run dev`, utwórz pokój testowy, dołącz z osobnego profilu, uzupełnij skład botami i wybierz **Środkowy Wyścig**. Włącz dźwięk z ikony głośnika na TV. Zapisano 28 zrzutów i 14,12 s nagrania Playwright w 1280 × 720, bez ścieżki audio. Głośność na fizycznym TV i czytelność z kanapy wymagają próby na docelowych urządzeniach. [Instrukcja uruchomienia](../README.md#środkowy-wyścig-z-13-botami)

