# GAME25 | Raport etapu 5.1

Nowe gry Dyktatora używają wersji zasad 2. Agent dostaje +1 pkt za zwycięstwo Demokratów oraz +2 pkt za skuteczne trafienie Polityka lub zwykłego Faszysty. Za inne skuteczne trafienie, w tym w Dyktatora, dostaje −1 pkt. Atak zablokowany przez Lekarza daje 0 pkt. Agent pozostaje Neutralny, a wyniki jego ataków i bonus są widoczne w podsumowaniu. Detektyw domyślnie używa wariantu B. Wariant A jest dostępny w ustawieniach zaawansowanych. W obu wariantach Dyktator wygląda jak Demokrata.

Bot Agenta preferuje demokratyczne ustawy i ocenia rząd według zaufania do Lidera i Zastępcy oraz ryzyka kolejnego odrzucenia. Cele ataków wyznacza na podstawie publicznej historii i własnej listy dotychczasowych celów. Przy słabych przesłankach częściej powstrzymuje się od ataku. Heurystyka nie odczytuje wyniku wcześniejszych ataków, punktacji ani tajnych ról.

## Porównanie symulacji

Każda kolumna obejmuje 1000 gier na 14 osób w każdej wersji. Ziarno 25 i kolejność losowania są te same co w etapie 5. Odtworzone wyniki bazowe zgadzają się z zachowanymi plikami etapu 5. Każda komórka pokazuje **etap 5 → etap 5.1**. Symulacja zmienia jednocześnie punktację i decyzje bota Agenta.

| Miara | Standard A | Standard B | Ostrożny A | Ostrożny B |
|---|---:|---:|---:|---:|
| Wygrane Demokratów | 46,1% → 46,1% | 46,3% → 46,3% | 46,1% → 46,1% | 46,3% → 46,3% |
| Wygrane Faszystów | 53,9% → 53,9% | 53,7% → 53,7% | 53,9% → 53,9% | 53,7% → 53,7% |
| Średni wynik Agenta | −2,144 → 1,467 | −2,138 → 1,470 | −0,208 → 0,993 | −0,210 → 0,993 |
| Średni wynik Agenta po wygranej Demokratów | −1,705 → 2,178 | −1,680 → 2,192 | −0,438 → 1,328 | −0,436 → 1,328 |
| Średni wynik Agenta po wygranej Faszystów | −2,519 → 0,859 | −2,533 → 0,847 | −0,011 → 0,707 | −0,015 → 0,704 |
| Ataki Agenta na grę | 4,722 → 4,050 | 4,719 → 4,046 | 1,356 → 0,731 | 1,355 → 0,730 |
| Prawidłowe trafienia Agenta | 1804 → 1680 | 1804 → 1679 | 620 → 421 | 619 → 420 |
| Błędne trafienia Agenta | 2876 → 2354 | 2873 → 2351 | 724 → 310 | 724 → 310 |
| Ataki Agenta zablokowane przez Lekarza | 42 → 16 | 42 → 16 | 12 → 0 | 12 → 0 |
| Gry bez ataku Agenta | 0,4% → 1,5% | 0,4% → 1,5% | 19,9% → 43,4% | 19,8% → 43,4% |
| Samodzielne 1. miejsce Agenta | 2,6% → 15,0% | 2,7% → 15,1% | 2,5% → 1,6% | 2,5% → 1,6% |
| Dzielone 1. miejsce Agenta | 2,1% → 10,2% | 2,1% → 10,3% | 4,2% → 10,0% | 4,2% → 10,0% |
| Mediana rankingu Agenta | 0,000 → 6,154 | 0,000 → 6,154 | 1,923 → 3,846 | 1,923 → 3,846 |
| Ranking Agenta poniżej 2 pkt | 72,1% → 28,8% | 72,3% → 28,7% | 52,3% → 20,8% | 52,4% → 20,8% |
| Ranking Agenta powyżej 8 pkt | 5,2% → 21,9% | 5,3% → 22,0% | 7,1% → 4,7% | 7,1% → 4,6% |
| Średni wynik Szaleńca | 1,457 → 1,294 | 1,457 → 1,294 | 0,966 → 0,832 | 0,966 → 0,832 |

### Średni ranking wszystkich ról

| Rola | Standard A | Standard B | Ostrożny A | Ostrożny B |
|---|---:|---:|---:|---:|
| Demokrata | 5,140 → 4,886 | 5,147 → 4,893 | 5,100 → 5,048 | 5,108 → 5,056 |
| Detektyw | 5,140 → 4,886 | 5,147 → 4,893 | 5,100 → 5,048 | 5,108 → 5,056 |
| Lekarz | 5,140 → 4,886 | 5,147 → 4,893 | 5,100 → 5,048 | 5,108 → 5,056 |
| Faszysta Polityk | 5,561 → 5,377 | 5,547 → 5,362 | 5,562 → 5,419 | 5,548 → 5,405 |
| Faszysta | 5,561 → 5,377 | 5,547 → 5,362 | 5,562 → 5,419 | 5,548 → 5,405 |
| Dyktator | 5,561 → 5,377 | 5,547 → 5,362 | 5,562 → 5,419 | 5,548 → 5,405 |
| Agent Specjalny | 1,666 → 4,905 | 1,667 → 4,915 | 2,823 → 4,158 | 2,816 → 4,159 |
| Szaleniec | 4,970 → 4,498 | 4,967 → 4,495 | 4,128 → 3,778 | 4,125 → 3,775 |

Średni wynik wewnętrzny Demokraty, Detektywa i Lekarza pozostał na 1,383 pkt w A i 1,389 pkt w B. Dla Polityka, Faszysty i Dyktatora wyniósł odpowiednio 2,156 i 2,148 pkt w obu profilach. Ich średni ranking się obniżył, bo Agent zajmuje wyższe miejsca.

### Rozkład wyniku wewnętrznego Agenta

Liczby w komórkach to liczba gier na 1000.

| Wynik | Standard A | Standard B | Ostrożny A | Ostrożny B |
|---:|---:|---:|---:|---:|
| −12 | 5 → 0 | 5 → 0 | 0 → 0 | 0 → 0 |
| −10 | 25 → 0 | 25 → 0 | 0 → 0 | 0 → 0 |
| −8 | 53 → 0 | 53 → 0 | 2 → 0 | 2 → 0 |
| −6 | 109 → 1 | 108 → 1 | 15 → 0 | 15 → 0 |
| −5 | 0 → 6 | 0 → 6 | 0 → 0 | 0 → 0 |
| −4 | 195 → 17 | 195 → 17 | 88 → 0 | 88 → 0 |
| −3 | 0 → 30 | 0 → 30 | 0 → 0 | 0 → 0 |
| −2 | 232 → 61 | 232 → 61 | 245 → 11 | 246 → 11 |
| −1 | 0 → 113 | 0 → 112 | 0 → 114 | 0 → 113 |
| 0 | 196 → 119 | 198 → 119 | 363 → 278 | 362 → 279 |
| 1 | 0 → 155 | 0 → 155 | 0 → 282 | 0 → 282 |
| 2 | 131 → 147 | 129 → 147 | 210 → 175 | 210 → 175 |
| 3 | 0 → 124 | 0 → 124 | 0 → 88 | 0 → 89 |
| 4 | 49 → 114 | 50 → 117 | 71 → 34 | 71 → 33 |
| 5 | 0 → 70 | 0 → 68 | 0 → 13 | 0 → 13 |
| 6 | 5 → 32 | 5 → 32 | 6 → 3 | 6 → 3 |
| 7 | 0 → 11 | 0 → 11 | 0 → 2 | 0 → 2 |

### Rozkład punktów rankingowych Agenta

| Przedział | Standard A | Standard B | Ostrożny A | Ostrożny B |
|---|---:|---:|---:|---:|
| Od 0 do poniżej 2 | 721 → 288 | 723 → 287 | 523 → 208 | 524 → 208 |
| Od 2 do poniżej 4 | 163 → 196 | 161 → 196 | 273 → 462 | 273 → 462 |
| Od 4 do poniżej 6 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| Od 6 do 8 włącznie | 64 → 297 | 63 → 297 | 133 → 283 | 132 → 284 |
| Powyżej 8 | 52 → 219 | 53 → 220 | 71 → 47 | 71 → 46 |

W domyślnym wariancie B, w profilu standardowym, Agent dużo rzadziej kończy poniżej 2 pkt rankingowych i częściej wygrywa samodzielnie. Jego średni ranking 4,915 jest bliski średnim głównych frakcji, ale 22% gier powyżej 8 pkt pokazuje, że nadal może uzyskać bardzo wysoki wynik. Profil ostrożny daje mniej skrajnych wyników i więcej rozgrywek bez ataku. Mniejsza liczba trafień ogranicza także okazje do zdobywania punktów przez Szaleńca. Udział zwycięstw frakcji pozostał taki sam w tych próbach. Zależność od profilu jest silniejsza od różnicy A/B. Wynik opisuje przyjęte heurystyki, a rzeczywista grupa może inaczej reagować na nową nagrodę.

## Testy i wdrożenie

Migrację `20261203002600_dictator_agent_balance.sql` zastosowano na `game25-dev`. Historia zawiera 26 zgodnych migracji, dry-run jest pusty, a trzy sprawdzone przebiegi Cron co 2 s zakończyły się sukcesem. Porównanie sumy kontrolnej dwóch zakończonych instancji, ich zdolności i 28 wpisów w księdze dało przed i po wdrożeniu ten sam wynik. Lokalny test sprawdził również identyczność historycznej projekcji oraz rankingu po zastosowaniu migracji.

Zaliczono 74 testy Vitest, lint, typecheck oraz build. Lokalna próba Playwright sprawdziła pełny przebieg Dyktatora i bonus na ekranie punktacji. Testy serwerowe potwierdziły wynik ujemny, przyznanie i brak bonusu, ochronę Lekarza, sumowanie trafień oraz wyłączenie głosu Agenta z finałowego rozstrzygnięcia.

W jednej ukierunkowanej próbie live na `game25-dev` rozegrano pięciorundowy turniej testowy z Agentem i 13 botami. RPC potwierdził domyślny wariant B. Tester zaatakował każdą z 13 pozostałych osób, aby pokryć wszystkie role. Trzy trafienia po +2 pkt i dziesięć błędów po −1 pkt dały −4 pkt za ataki. Bonus Demokratów podniósł wynik do −3 pkt, co dało 14. miejsce i 0 pkt w rankingu. Ochrony nie odnotowano w tej próbie. Jej wynik 0 pkt potwierdził osobny lokalny test. Runner ponownie użył puli 16 sesji i nie utworzył nowych kont gości.

Zmiany obejmują migrację, opis roli w `src/domain/dictator.ts`, ustawienie w `src/views/EngineAdmin.tsx`, podsumowanie w `src/ui/DictatorPresentation.tsx`, symulator `scripts/simulate-dictator.ts` wraz z testami SQL i Playwright oraz dokumentację.

Uruchomienie gry w PowerShell przez `npm.cmd run dev`. Symulacje odtwarzają poniższe polecenia. Pełne rozkłady punktów zapisują się w `test-results/stage-5-1/`.

```powershell
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5 --profile=standard
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5 --profile=cautious
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.1 --profile=standard
npm.cmd run simulate:dictator -- --runs=1000 --seed=25 --rules=5.1 --profile=cautious
```
