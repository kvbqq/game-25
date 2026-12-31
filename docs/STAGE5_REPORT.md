# GAME25 | Raport etapu 5

Ten raport zachowuje wyniki pierwotnych zasad. Aktualne zasady i porównanie balansu opisuje [raport etapu 5.1](STAGE5_1_REPORT.md).

## Dyktator

Dyktator korzysta z istniejącego stanu turnieju, blokady transakcyjnej, odzyskiwania sesji, zegara, Realtime i księgi punktów. Przebieg obejmuje osiem ról, tajne głosowanie, talię trzydziestu kart, kolejkę Liderów według rankingu, zdolności rozstrzygane przy zapisie i automatyczny finał. Klasyfikacja obsługuje ujemny wynik Agenta oraz dotychczasowe średnie za remisowe miejsca. Szczegóły widoczne na telefonie po finale obejmują role, karty i zdolności. Indywidualne głosy pozostają tajne.

W testowym pokoju można wybrać wariant Detektywa, wymusić rolę pierwszego aktywnego gracza oraz ustawić strategie domyślne, czerwone ustawy, niebieskie ustawy albo odrzucanie rządów. Trwałe ustawienia są blokowane przy starcie. Test wymuszonej roli zwykłego Faszysty wymaga co najmniej 14 uczestników.

## Weryfikacja lokalna

Zaliczono 71 testów Vitest, 16 scenariuszy Playwright, ESLint, TypeScript oraz build Vite. Próby zrzutów i mierzenia audio uruchomiono dodatkowo osobno.

- Testy SQL obejmują składy 12–15 osób, wiedzę ról i blokadę bezpośredniego odczytu talii. Sprawdzają remis 7:7, losową ustawę po dwóch porażkach, odrzucenie rządu bez ważnych głosów, pominięcie Lidera i odrzucenie niedozwolonej nominacji z jednokrotnym dodaniem 60 sekund.
- Osobne przypadki obejmują odzyskanie kart Lidera na nowej sesji, oczekiwanie po terminie, ponowienie zapisu, ochronę, spóźnioną ochronę, wcześniej rozpoczęty rząd po ataku na Zastępcę i publikację skazania po zmianie rundy. Sprawdziliśmy pięć niebieskich ustaw oraz dwa finały po pięciu czerwonych ustawach, z wynikiem 3:2:2:1 i remisem 4:4. Kontrola księgi potwierdza pojedynczy wpis na uczestnika i wystąpienie ujemnego wyniku Agenta.
- Playwright sprawdził główny ekran i etapy finału w 1280 × 720 i 1920 × 1080 oraz telefon o szerokości 390 px. Test odłączył Lidera oraz Zastępcę podczas ich wyborów i potwierdził oczekiwanie po 00:00. Po zapisie ataku Polityka zerwał odpowiedź HTTP. Telefon przy ponownym odczycie rozpoznał wykorzystaną zdolność, a baza zachowała pojedynczy wpis. Zapisano 13 zrzutów.
- Test zdarzeń TV sprawdził brak sygnału samego zapisu zdolności i dźwięk po publicznym ogłoszeniu skazania. Chromium zmierzył składową około 740 Hz i amplitudę powyżej 0,24 na wyjściu Web Audio. Przyrost liczby głosów nie wyzwala osobnego dźwięku.

## Wdrożenie i weryfikacja live

Migracje `20261203002100`–`20261203002500` wdrożono na `game25-dev`. Historia zawiera 25 zgodnych wpisów. Po wdrożeniu dry-run zwrócił `Remote database is up to date`. Zadanie `game25-automation` pozostało aktywne co 2 s, a pięć wyrywkowo sprawdzonych wykonań zakończyło się sukcesem.

W próbie 14 sesji Auth rozegrano Mniejszość, Targ i pięciorundowego Dyktatora. Mniejszość i Targ miały po jednej skonfigurowanej rundzie. Panel zamknięto po potwierdzeniu startu, a decyzje uczestników przeszły przez rzeczywiste API. Sprawdzono remis 7:7, odzyskanie sesji Lidera z prywatną ręką, brak publicznej rewizji po tajnym zapisie Polityka, ujawnienie skazania oraz sumę rankingu z trzech konkurencji. Finał poprawnie wskazał Dyktatora. Test zaliczono w około 3,5 minuty. Runner ponownie użył 16 z 16 zapisanych sesji.

Druga próba rozegrała pięć rund z udziałem jednego człowieka i 13 botów. Test potwierdził przydział wymuszonej roli Detektywa w wariancie B, odrzucenie nominacji po skazaniu, przejście do finału i wygraną Faszystów. Gra i finał przeszły bez otwartej karty administratora. Test trwał około 3,6 minuty. Każda próba miała 14 wpisów w księdze Dyktatora. Z opóźnieniem ogłoszono skazania po 61,99 s i 60,47 s. W przebiegu botów jedno wcześniejsze ogłoszenie nastąpiło po 38,29 s od ataku.

## Poprawki podczas wdrożenia

- Lokalny test migracji wykrył błędny separator funkcji SQL. Plik poprawiono przed wdrożeniem.
- Pierwsza próba live czekała na powrót Targu do lobby tylko tyle, ile trwała prezentacja klasyfikacji. W kolejnym przebiegu test zamknął kartę przed potwierdzeniem zapisu startu Dyktatora. Zwiększono czas tylko po stronie testu i dodano oczekiwanie na zegar. Przerwane pokoje testowe zakończono, zachowując historię.
- Test zrzutów początkowo wybierał kandydata z formularza negocjacji, zanim telefon zdążył wyświetlić formularz ostatecznej nominacji. Test oczekuje teraz na właściwy przycisk.
- Test scenariusza dwóch ataków uwzględnia ochronę, gdy losowanie przydzieli funkcję pierwszego Lidera chronionemu Szaleńcowi. Test pomiaru dźwięku szuka komunikatu w planszy, żeby odróżnić go od opcji odsłuchu w menu TV.

## Zmienione pliki

- SQL i mechanika obejmują pięć migracji w `supabase/migrations/`, typy i nazwy w `src/domain/dictator.ts` oraz kontrakt RPC w `src/data/lobby-api.ts`.
- Widoki obejmują `src/ui/DictatorPresentation.tsx`, `src/views/DictatorControls.tsx`, aktualizacje panelu administratora, telefonu, prezentacji turnieju i `src/styles.css`. Dźwięk rozszerzają `src/domain/sound.ts` i `src/ui/TvSound.tsx`.
- Weryfikacja obejmuje `supabase/dictator.test.ts`, testy dźwięku, Playwright lokalny i live oraz `scripts/simulate-dictator.ts`. Zasady i uruchomienie są opisane w `docs/` i `README.md`.

## Symulacja balansu

Warianty korzystały z tych samych ziaren, rozkładu ról i talii dla odpowiadających sobie gier. Symulator pobiera z lokalnego PostgreSQL mapę interpretacji roli Detektywa i przelicznik punktów za miejsca. Następnie odtwarza rundy bez zegara i dostępu do Supabase. Heurystyki obejmują publiczne ustawy, ocenę zaufania, wiedzę frakcyjną oraz własne obserwacje. Wynik opisuje zachowanie tych strategii. Ludzie mogą zupełnie inaczej negocjować, blefować, wybierać cele i odrzucać rządy.

| Profil standardowy, po 1000 gier na wariant | A | B |
|---|---:|---:|
| Wygrane Demokratów | 46,1% | 46,3% |
| Wygrane Faszystów | 53,9% | 53,7% |
| Wygrane Demokratów przez ustawy | 39,2% | 39,5% |
| Wygrane Demokratów przez wskazanie | 6,9% | 6,8% |
| Poprawne wskazanie wśród finałów | 11,35% | 11,24% |
| Średnia liczba rund | 7,727 | 7,726 |
| Średnia liczba głosowań | 7,919 | 7,920 |
| Średnia liczba losowych ustaw | 0 | 0 |
| Średnia liczba ataków Polityków | 1,908 | 1,908 |
| Ataki zablokowane przez Lekarza | 3,35% | 3,35% |
| Średni wynik Agenta | −2,144 | −2,138 |
| Trafienia Agenta | 1804 | 1804 |
| Błędne skuteczne ataki Agenta | 2876 | 2873 |
| Średni wynik Szaleńca | 1,457 | 1,457 |

| Rola | Średni ranking A / B | Pierwsze lub dzielone pierwsze miejsce A / B |
|---|---:|---:|
| Demokrata | 5,140 / 5,147 | 33,2% / 33,3% |
| Detektyw | 5,140 / 5,147 | 33,2% / 33,3% |
| Lekarz | 5,140 / 5,147 | 33,2% / 33,3% |
| Faszysta Polityk | 5,561 / 5,547 | 45,0% / 44,8% |
| Faszysta | 5,561 / 5,547 | 45,0% / 44,8% |
| Dyktator | 5,561 / 5,547 | 45,0% / 44,8% |
| Agent Specjalny | 1,666 / 1,667 | 4,7% / 4,8% |
| Szaleniec | 4,970 / 4,967 | 24,9% / 24,9% |

W obu wariantach pierwszy skuteczny atak na Szaleńca przypadał na rundy 1–9 odpowiednio w 5,7%, 10,4%, 7,0%, 4,7%, 5,7%, 6,0%, 3,7%, 2,8% i 1,3% gier. Punkty dawały rundy 1–6. Profil ostrożniejszy, także po 1000 gier w A i B, dał Agentowi średnio −0,208 i −0,210 pkt, a Szaleńcowi po 0,966 pkt. Preferowanie drugiej nominacji dawało dużo zatwierdzeń, dlatego w tych próbach nie pojawiła się losowa ustawa. Ten przypadek został sprawdzony osobno przez testy reguł. Różnice A/B są małe w porównaniu ze zmianą wyników Neutralnych przy ostrożniejszym atakowaniu. Domyślne A pozostaje w konfiguracji.

## Jedna przykładowa rozgrywka

Ziarno 25, wariant A i 14 osób. Numery oznaczają osoby w kolejce Liderów. Pozycje kart liczone są od jedynki, a indeks uchwalonej karty odnosi się do pierwotnej ręki Lidera.

| Runda | Rząd | ZA / PRZECIW | Ręka Lidera | Odrzucona → uchwalona | Ustawa |
|---|---|---|---|---|---|
| 1 | 1 → 4 | 9 / 5 | czerwona, czerwona, czerwona | 1 → 2 | czerwona |
| 2 | 2 → 13 | 7 / 7 | czerwona, czerwona, niebieska | 1 → 3 | niebieska |
| 3 | 3 → 8 | 8 / 6 | niebieska, niebieska, czerwona | 3 → 1 | niebieska |
| 4 | 4 → 9 | 11 / 3 | czerwona, czerwona, czerwona | 1 → 2 | czerwona |
| 5 | 5 → 8 | 11 / 3 | niebieska, niebieska, czerwona | 1 → 3 | czerwona |
| 6 | 7 → 13 | 12 / 2 | czerwona, czerwona, czerwona | 1 → 2 | czerwona |
| 7 | 8 → 4 | 12 / 2 | niebieska, niebieska, czerwona | 1 → 3 | czerwona |

W rundzie 2 Lekarz ochronił gracza 2, a 32 s później zablokował atak Agenta. Polityk 1 skutecznie skazał Agenta 6. Ogłoszenie nastąpiło po 52 s czasu symulacji. Runda 5 przyniosła skazanie gracza 11 z ogłoszeniem po 46 s. W rundzie 6 Agent trafił Szaleńca 5, który otrzymał jeden punkt. W finale Dyktator 9 otrzymał zero ważnych głosów. Faszyści wygrali, a osoby 1, 4, 8 i 9 zdobyły po 4 pkt i dzieliły pierwsze miejsce. Agent 6 zakończył na 14. miejscu z wynikiem −2. Pełne role, pozostałe ataki, śledztwa i rozkład głosów są w lokalnym pliku wyników symulacji.

## Uruchomienie i artefakty

```powershell
npm.cmd run dev
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5 --out=test-results/stage-5/balance.json
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5 --profile=cautious --out=test-results/stage-5/balance-cautious.json
```

W `/admin` utwórz pokój testowy, połącz TV, a następnie dołącz w osobnym profilu przez `/play`. Uruchom turniej, wybierz **Dyktator**, ustaw **Rola pierwszego gracza**, zapisz konfigurację i zastosuj **Ustaw szybki test**. Na TV włącz dźwięk ikoną głośnika. [Instrukcja w README](../README.md#dyktator-z-13-botami)

Zrzuty są w `test-results/stage-5/zrzuty/`, a wyniki symulacji w `test-results/stage-5/balance.json` i `balance-cautious.json`. Kody dostępu i dane logowania pozostają w lokalnej konfiguracji.

## Ograniczenia

Proste heurystyki botów służą do przechodzenia faz i porównania zachowań. Przy bardzo krótkim ustawieniu prezentacji operator może szybciej przejść do następnego ekranu niż użytkownicy przeczytają pełne podsumowanie. Dostępne są dłuższe czasy i osobne podsumowanie telefonu. Zrzuty przedstawiają Chromium. Czytelność z kilku metrów, głośność na docelowym TV i dotyk na fizycznych telefonach pozostają do sprawdzenia.
