# GAME25 | Raport techniczny etapu 9

## Oprawa i sterowanie

Na `/display` działa wspólny mikser Web Audio z siedmioma podkładami i 36 efektami. Pakiet zawiera lokalne pliki MP3, łącznie 3 231 433 bajty. Podkład zaczyna się po aktywacji audio i trwa przez kolejne rundy. Przy zmianie utworu ścieżki przechodzą płynnie jedna w drugą. W napięciu przed finałowym werdyktem podkład wygasa, krótki motyw kończy się przed ogłoszeniem i zostawia miejsce na fanfarę. Telefon i panel administratora nie otwierają miksera.

Menu głośnika na TV ma cztery suwaki. Wartości początkowe to głośność główna 75%, muzyka 15%, efekty standardowe 40% i fanfary 90%. W obrębie grupy efektów zegar ma poziom odpowiadający 65%, a ważne zdarzenia 80% przy ustawieniach początkowych. Można wyłączyć muzykę lub efekty z fanfarami, a także wyciszyć całość. Ustawienia zapisują się w przeglądarce. Po przeładowaniu TV przeglądarka ponownie wymaga kliknięcia **Włącz dźwięk**.

Identyfikator konkurencji, fazy, rundy albo publicznego zdarzenia zapobiega ponowieniu. Mikser wybiera główny efekt według priorytetu. Krótkie potwierdzenie kompletu może poprzedzić werdykt, a werdykt ma pierwszeństwo przed końcówką odliczania. ZMIANA i publiczne skazanie mogą przerwać niższy priorytet. Zdarzenia z kilku równoczesnych ZMIAN mogą dzielić jeden sygnał. Muzyka schodzi do 64% bieżącego poziomu pod zegarem i do 22% pod ważnym efektem lub fanfarą. Po efekcie płynnie wraca. Przy utracie połączenia lub ukryciu karty TV wycisza miks. Po odzyskaniu stanu bieżąca scena stanowi punkt odniesienia do kolejnych efektów. Przejściowa ponowna synchronizacja w aktywnej karcie zachowuje ostatni odczyt, dzięki czemu świeży werdykt może zabrzmieć.

Efekty korzystają z publicznej projekcji TV i obowiązujących terminów. Zapis indywidualnego głosu, prywatna rola, karta, atak, ochrona i prywatne użycie SEKRETU są bezgłośne. Podkład Dyktatora zachowuje się tak samo podczas prywatnych decyzji. Błędny lub brakujący plik pomija się w mikserze, a akcje i timery działają dalej.

## Mapa efektów

Nazwy w tabeli odpowiadają plikom `.mp3` w `public/audio/`.

| Obszar | Zdarzenia i pliki |
| --- | --- |
| Wspólne | Start gry `opening`, początek rundy `round`, sekundy 5–1 `tick`, 00:00 `zero`, komplet decyzji `decisionsComplete`, ogólne ujawnienie `results`, zwycięstwo w grze `winner`. Zegar gra wyłącznie w aktywnej fazie wymagającej decyzji. |
| Mniejszość | Ujawnienie liczebności zaczyna się krótkim narastaniem. Ten sam klip niesie akord zwycięskiej drużyny `minorityWin` lub niski akcent braku zwycięzcy `minorityDraw`. |
| Targ | Publiczna ZMIANA `marketChange`, ujawnienie utajnienia rynku `marketHidden`, rozliczenie sprzedaży `marketSales`, publikacja danych z SEKRETÓW `marketSecrets`, ogłoszenie odbiorcy `marketAward`. Sprzedaż i ujawnienie działają zbiorczo dla rundy. |
| Dyktator | Zatwierdzenie rządu `dictApproved`, odrzucenie `dictRejected`, ustawy demokratyczna `dictBlue` i faszystowska `dictRed`, losowa ustawa `dictRandom`, publiczne skazanie `dictScandal`, otwarcie finałowych negocjacji `dictSuspense`, ujawnienie tożsamości `dictIdentity`, ogłoszenie frakcji `dictVictory`. Przy losowej ustawie działa jeden narastający klip z rozstrzygnięciem. |
| Środkowy Wyścig | Jeden efekt przy wspólnej animacji ruchów `raceMove`, ujawnienie sojuszy wraz z klasyfikacją `raceAllies`, ciekawostki `raceRecords`. |
| Bunt na Statku | Dzwon przy publicznym wypłynięciu `mutinyBell`, łup `mutinyTreasure`, udany bunt `mutinyCannon`, stłumiony bunt `mutinyDefended`, wyprawy bez wypłynięcia `mutinyStranded`. Gdy statki mają różne wyniki, gra jeden wspólny efekt w kolejności udany bunt, stłumiony bunt, łup, brak wypłynięcia. |
| Wielki finał | Otwarcie `finaleOpening`, dalsze miejsca `finalePlaces`, zajęte miejsca podium `finalePodium`, napięcie `finaleSuspense`, cisza, zwycięzcy `finaleVictory`. Jeden efekt na grupę remisujących. Po odświeżeniu w trakcie ogłoszenia fanfara się nie powtarza. |

## Materiały i licencje

Wykorzystane źródła mają licencję [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Do projektu trafiły przetworzone kopie. Efekty powstały z montażu fragmentów, nagrań foley i krótkich motywów instrumentalnych. Kenney udostępnia oryginalne paczki z licencją CC0. Użyte kopie poszczególnych plików pochodzą z publicznego katalogu zachowującego autora, licencję i link producenta. [Katalog asset-library](https://github.com/S3M1TR4SH/asset-library/blob/main/catalog.json)

| Plik docelowy lub zastosowanie | Autor i oryginał | Licencja i źródło |
| --- | --- | --- |
| `music-lobby.mp3` | hernandack, *Swinging Sweet.ogg* | CC0. [Short Loops Background Music Pack](https://opengameart.org/content/short-loops-background-music-pack) |
| `music-minority.mp3` | hernandack, *A Brand New Wisdom.ogg* | CC0. [Short Loops Background Music Pack](https://opengameart.org/content/short-loops-background-music-pack) |
| `music-market.mp3` | Cleyton Kauffman, *Buy Something! (Radio Edit).ogg*, fragment od 4 s | CC0. [Shop Theme](https://opengameart.org/content/shop-theme) |
| `music-dictator.mp3` | iamoneabe, `dark_things_loop.mp3` | CC0. [Dark Things Loop](https://opengameart.org/content/dark-things-loop) |
| `music-race.mp3` | hernandack, *Just Saying Tho.ogg* | CC0. [Short Loops Background Music Pack](https://opengameart.org/content/short-loops-background-music-pack) |
| `music-mutiny.mp3` | Komiku / Loyalty Freak Music, `Komiku_-_12_-_Pirates_libertaires.mp3`, gitarowy fragment od 12 s | CC0. [Pirates libertaires](https://opengameart.org/node/82251) |
| `music-finale.mp3`, warstwy Dyktatora, SEKRETÓW i finału | skrjablin, `the_final_battle.ogg`, podkład z otwarcia od 1,8 s | CC0. [The Final Battle](https://opengameart.org/content/the-final-battle) |
| Zegar | AntumDeluge, `clock-1.wav` z `ticking_clock.zip`, pojedynczy tik od około 0,15 s | CC0. [Ticking Clock](https://opengameart.org/node/16323) |
| Dzwon, akcenty końcowe, ZMIANA, skazanie, filmowe uderzenie i warstwy fanfar | Brian MacIntosh, `bong1.wav`, `thud2.wav`, `clink1.wav` | CC0. [Metal Impact Sounds](https://opengameart.org/content/metal-impact-sounds) |
| Sprzedaż, łup, SEKRETY i nagroda | Vinrax, `coin_drop.wav` | CC0. [Coin Drop](https://opengameart.org/content/coin-drop) |
| Ujawnienia, ruch i krótkie narastania | artisticdude, `swish-2.wav`, `swish-9.wav` z `swishes.zip` | CC0. [Swishes Sound Pack](https://lpc.opengameart.org/content/swishes-sound-pack) |
| Krótkie motywy, rozstrzygnięcia i miejsca podium | Kenney, `pizzicato.ogg`, `hit.ogg`, `steel.ogg` | CC0. [Music Jingles](https://kenney.nl/assets/music-jingles) |
| Warstwa początku rundy i ciekawostek | Kenney, `place.ogg` | CC0. [Interface Sounds](https://kenney.nl/assets/interface-sounds) |
| Motywy sukcesu, nagroda i główna fanfara | Graciano Choc, `winmelody.ogg`, w największej fanfarze około 4 s otwarcia z warstwą orkiestrową, dzwonem i akcentem | CC0. [Win Fanfare](https://opengameart.org/content/win-fanfare) |

## Pomiary

- FFmpeg zdekodował wszystkie 43 pliki. To MP3 stereo w 44,1 kHz, z przepływnością 112 kb/s dla muzyki i 96 kb/s dla efektów. W pomiarze EBU R128 szczyty true peak wyniosły od −12,2 do −4,9 dBTP. Znormalizowana głośność pętli wyniosła od −25,0 do −21,3 LUFS przed suwakiem muzyki. Ostatnie tyknięcia mają wyższy szczyt i wyraźny, osobny akcent przy 00:00.
- Po przycięciu podkłady mają od 15,70 do 37,64 s, a ich połączenie korzysta z 120–450 ms nakładki. Różnica próbek na granicy pętli mieści się między −69,1 a −36,5 dBFS. Przerwy na końcu dwóch oryginalnych podkładów przycięto. Przeglądarka zachowała jedno źródło muzyki w kolejnych rundach.
- Chromium mierzył próbki PCM na wyjściu Web Audio. Sprawdzono sygnał ZMIANY przy dwóch prawie równoczesnych zmianach, publiczne skazanie i ustawę Dyktatora, zegar Mniejszości i nagrodę Targu. Testy sprawdzały harmonogram przyciszania muzyki, wyciszenie, osobne przełączniki, zachowanie po odświeżeniu, brak powtórki fanfary, ciszę przed finałowym ogłoszeniem i błąd HTTP 404 dla efektu początku rundy.
- W próbie finału z remisem zarejestrowano pięć tyknięć i jeden akcent 00:00. Szczyt tykania wyniósł 0,355 pełnej skali, a finałowej fanfary 0,265 przy głośności fanfar ustawionej na 85%. Od końca klipu napięcia do startu fanfary upłynęło 0,815 s. W badanym oknie 360 ms tuż przed fanfarą zmierzono zero na wyjściu.

Nie przeprowadzono odsłuchu na fizycznym telewizorze ani pomiarów w sali z uczestnikami. Wyniki opisują pliki i wyjście Chromium. Słyszalność w trakcie rozmów oraz odczuwalny charakter oprawy zależą też od głośników i akustyki pomieszczenia.

## Domyślne czasy i migracja

| Gra | Domyślne czasy w sekundach |
| --- | --- |
| Mniejszość | Wprowadzenie 20, rozmowy i głos 180, wyniki 15, klasyfikacja 30. |
| Targ | Wprowadzenie 20, negocjacje 300, ceny 60, wyniki 25, klasyfikacja i SEKRETY 60, wybór nagrody 60, prezentacja nagrody 15. Ostateczne zestawienie ze zdobytymi punktami zachowuje dotychczasowe 60 s. |
| Dyktator | Wprowadzenie 30, rola 30, negocjacje i nominacja 240, głosowanie 60, Lider 45, Zastępca 45, wynik 10, ustawa 15, negocjacje finałowe 240, wskazanie Dyktatora 60, ręczne zakończenie podsumowania. |
| Środkowy Wyścig | Wprowadzenie z sojusznikiem 30, rozmowy i ruch 180, animacja 8, ręczne zakończenie podsumowania. |
| Bunt na Statku | Wprowadzenie 30, wybór wyprawy 30, rekrutacja 180, ujawnienie załóg 10, negocjacje i bunt 120, wyniki 20, ręczne zakończenie podsumowania. |

Migracja `20261203003500_event_timings.sql` zmienia domyślne czasy nowych instancji Mniejszości, Targu i Dyktatora. Katalog Wyścigu i Buntu zawierał już zatwierdzone czasy. Długość prezentacji nagrody Targu jest konfigurowalna i zapisywana z konfiguracją instancji. Łączna długość prezentacji nagrody i ostatecznej klasyfikacji mieści się w dotychczasowym limicie godziny dla zegara fazy. Serwer zapamiętuje termin, a TV w pierwszym odcinku pokazuje pozostały czas prezentacji nagrody. Gry zapisane we wcześniejszych wersjach zachowują konfigurację i terminy. Testy sprawdzają również komplet decyzji i możliwość zatwierdzania po 00:00.

Wdrożenie dotyczyło tylko bazy `game25-dev` (`piuiewafydqazztrvtgt`). Plan przed wdrożeniem zawierał jedynie `03500`. `npm.cmd run db:push -- --yes` zastosował tę migrację. Po wdrożeniu historia wykazała 35 zgodnych pozycji i pusty dry-run. Cron `game25-automation` był aktywny co 2 s, ostatnie wykonanie zakończyło się sukcesem, a heartbeat w chwili odczytu miał 0,35 s.

## Próby na game25-dev

- Targ z jednym graczem i 13 botami. RPC zwrócił oczekiwane ustawienia wszystkich pięciu gier. Użyto krótkiego przebiegu Targu z zachowaną 15-sekundową prezentacją nagrody, po której TV pokazał ostatnią tabelę i wrócił do lobby. Zegar TV po pierwszym odczycie wskazał 00:15, Chrome odtworzył fanfarę raz, a szczyt na wyjściu wyniósł 0,362. Odbiorca uzyskał oczekiwane 10 pkt.
- Dwie rundy Mniejszości. Ostatni głos wpłynął odpowiednio 7,60 s przed terminem i 0,26 s po terminie. Publiczne wyniki były dostępne 182 ms i 209 ms od wysłania żądania. Zweryfikowano klasyfikację, powrót do lobby i trwały finał. Obie próby wykorzystały dotychczasowe 16 sesji testowych bez tworzenia nowych kont gości.

## Pliki i sprawdzenie

| Polecenie lub zestaw | Wynik |
| --- | --- |
| `npm.cmd run check` | Lint, 132 testy Vitest w 15 plikach i kompilacja Vite zakończone poprawnie. W `dist/audio/` znalazły się wszystkie 43 pliki. |
| `npm.cmd run typecheck` | Brak błędów TypeScript. |
| `npm.cmd run test:e2e` | 6 testów podstawowych widoków i kodu QR zakończonych poprawnie. |
| Playwright z `GAME25_LOCAL_ENGINE_E2E=1` | 21 testów Chromium z PGlite zakończonych poprawnie. |
| Playwright z `GAME25_LIVE_TESTS=1` i filtrem `etap 9\|etap 8\.1` | 2 ukierunkowane próby na rzeczywistym Supabase zakończone poprawnie. |

Pierwsza próba miksera wykazała, że odczyt wywołany przy odzyskaniu fokusu mógł pominąć świeży efekt werdyktu. TV zachowuje teraz poprzedni stan w czasie krótkiej synchronizacji i zeruje go przy utracie połączenia. Ponowna próba oraz pełna regresja przeszły poprawnie.

- `public/audio/`, `src/audio/mixer.ts`, `src/domain/sound.ts`, `src/ui/TvSound.tsx`, `src/views/DisplayView.tsx` i `src/styles.css` zawierają bibliotekę, miks i menu TV.
- `supabase/migrations/20261203003500_event_timings.sql`, `src/domain/engine.ts`, `src/views/EngineAdmin.tsx` i `src/ui/MarketPresentation.tsx` obsługują nowe czasy, w tym prezentację nagrody Targu.
- Regresje obejmują `src/domain/sound.test.ts`, `supabase/stage9.test.ts`, `supabase/automation.test.ts`, `supabase/market.test.ts`, `e2e/audio-probe.ts`, `e2e/local-engine.spec.ts` i `e2e/live.spec.ts`. Instrukcje i specyfikację uzupełniono w `README.md`, `docs/UI_DESIGN.md` oraz `docs/GAME_DESIGN.md`.

Uruchom aplikację poleceniem `npm.cmd run dev`. Otwórz ekran TV z panelu `/admin`, kliknij głośnik i wybierz **Włącz dźwięk**.
