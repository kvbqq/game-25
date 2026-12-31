# GAME25 | Raport etapu 5.3

## Ręczny test Dyktatora

1. W `C:\Projects\game25` uruchom `npm.cmd run dev`. W `/admin` utwórz turniej testowy i otwórz TV. Dołącz w osobnym profilu przez `/play`. Skład z jednym człowiekiem i 13 botami pozwala sprawdzić każdą rolę.
2. Rozpocznij turniej i przygotuj **Dyktatora**. W sekcji **Ustawienia testera** wybierz swoją nazwę i **Rolę testera**. Przy jednym człowieku pole uczestnika uzupełni się samo. Zwykły Faszysta jest dostępny od 14 aktywnych uczestników.
3. Jeżeli chcesz nominować jako pierwszy, wybierz **Pozycja w kolejce Liderów → Pierwszy Lider**. Inne pozycje są dostępne do końca kolejki. Kliknij **Zapisz ustawienia**, potem **Rozpocznij Dyktatora**. Serwer przydziela role i miejsca przy starcie.
4. Użyj **Pomiń fazę** podczas prezentacji zasad, poznawania roli, negocjacji lub wyniku rundy. W pokoju testowym wystarcza jedno kliknięcie. Serwer zapisze „Test rozgrywki”. Po pominięciu negocjacji gra nadal oczekuje na nominację. Awaryjne zamknięcie głosowania ma osobną kontrolkę i wymaga potwierdzenia oraz uzasadnienia.
5. Włącz dźwięk na TV ikoną głośnika. Po piątej czerwonej ustawie plansza pokaże wprowadzenie **Kto jest Dyktatorem?** i przywróci historię rund do dyskusji. Po finale panel administratora czeka na przycisk **Zakończ podsumowanie**.

## Zmiany w widokach

- Poczekalnia TV dopasowuje nazwy do jednego wiersza w kafelkach o równej wysokości. Oznaczenie bota ma osobny wiersz. Rankingi wyróżniają własny wiersz podświetleniem. Rozwijane informacje w Dyktatorze, Targu i Mniejszości korzystają z chevronu 24 px i klikalnego nagłówka.
- Obie strony obracanej karty mają własne zaokrąglenie. Komunikat ostatniej szansy wyświetla się z własnym dźwiękiem i ma pierwszeństwo przed wcześniejszą animacją ustawy. Telefon podczas wskazywania Dyktatora wyjaśnia, czyje głosy są liczone i co oznacza remis.
- TV zestawia role, historię rund, karty oraz działania Polityków, Agenta, Lekarza, Detektywa i Szaleńca. Karty Lidera i Zastępcy mają osobne podpisy, przekreślenia odrzuceń i jedno wyróżnienie uchwalonej ustawy. Wynik Agenta i Szaleńca pochodzi z rozliczenia serwera. Podsumowanie czeka na administratora.

## Weryfikacja

| Próba | Wynik |
|---|---|
| Vitest, lint, typecheck, build | 96 testów Vitest zaliczonych. `npm.cmd run check` i osobne `npm.cmd run typecheck` przeszły. |
| SQL lokalnie | Wszystkie role oraz tryb losowy w składzie 1 + 13. Wybór drugiego człowieka i zachowanie kolejności pozostałych. Walidacja roli, miejsca, człowieka i blokady ustawień po starcie. Pomijanie czasu z audytem w trzech konkurencjach i wymaganie powodu przy awarii. |
| Playwright lokalnie | Siedem prób zaliczonych, w tym dwie etapu 5.3 i pięć regresji Targu, Mniejszości, rankingów i historycznego Dyktatora. Chromium sprawdziło 1280 × 720, 1920 × 1080 oraz okno 1160 × 650. W próbie maksymalnego finału widać 15 ról, dziewięć rund, 13 ataków Agenta i dziewięć śledztw. Zapisano cztery kadry obrotu karty i sprawdzono powrót do lobby po ręcznym zakończeniu podsumowania. |
| Playwright live | Jedna ukierunkowana próba na `game25-dev`. W pokoju z dwoma ludźmi i 13 botami drugi uczestnik został Detektywem i pierwszym Liderem. Sprawdzono trzy pominięcia, blokadę nominacji oraz ukrycie ustawień i tajnych danych. Użyto ponownie 16 sesji, utworzono 0 nowych. |

Migracja `20261203002800_dictator_test_settings.sql` została zastosowana na `game25-dev`. Lokalna i zdalna historia mają 28 zgodnych wersji. Dry-run zwrócił `Remote database is up to date`. Pięć sprawdzonych wywołań aktywnego Cron co 2 s zakończyło się sukcesem. Dwie wcześniejsze rozliczone instancje miały przed i po wdrożeniu 28 wpisów księgi z tą samą sumą kontrolną `92bc49de6b28dc3d25cc7812a00eb6d8`.

## Zrzuty

- [Ustawienia testera](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--90a43-iętnaście-nazw-w-poczekalni/zrzuty/01-ustawienia-testera.png)
- [Poczekalnia z 15 nazwami](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--90a43-iętnaście-nazw-w-poczekalni/zrzuty/02-poczekalnia-1280.png)
- [Rozwijany przycisk na telefonie](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--ca556-zdarzenia-TV-i-ręczny-finał/zrzuty/02-prywatna-rola.png)
- [Wprowadzenie do finału](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--ca556-zdarzenia-TV-i-ręczny-finał/zrzuty/20-kto-jest-dyktatorem.png)
- [Karta podczas obrotu](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--ca556-zdarzenia-TV-i-ręczny-finał/zrzuty/15-karta-klatka-580.png)
- [Pełne podsumowanie 1920 × 1080](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--ca556-zdarzenia-TV-i-ręczny-finał/zrzuty/17-podsumowanie-rundy-i-role-1920.png)
- [Maksymalne podsumowanie w oknie 1160 × 650](../test-results/stage-5-3-browser/local-engine-Dyktator-5-3--ca556-zdarzenia-TV-i-ręczny-finał/zrzuty/17-podsumowanie-rundy-i-role-1160.png)

## Zmienione pliki i ograniczenia

- Serwer i testy SQL obejmują nową migrację, `supabase/dictator.test.ts` i `supabase/local-engine.ts`.
- Widoki i kontrakt danych obejmują `src/views/{AdminRoom,EngineAdmin,DisplayView,DictatorControls,MarketControls}.tsx`, `src/ui/{ActionDisclosure,DictatorFinale,DictatorPresentation,MarketPresentation,TournamentGame}.tsx`, `src/styles.css`, `src/data/lobby-api.ts`, `src/domain/{dictator,engine,sound,sound.test}.ts`.
- Próby przeglądarkowe są w `e2e/local-engine.spec.ts` i `e2e/live.spec.ts`. Instrukcje zaktualizowano w README, dokumentacji architektury, UI, scenariuszach testowych i roadmapie.

Zestaw dziewięciu rund i maksymalnej liczby zdolności był przygotowany lokalnie do pomiaru interfejsu. Czytelność z odległości kilku metrów i dźwięk w przeglądarce fizycznego telewizora wymagają próby na docelowym sprzęcie.
