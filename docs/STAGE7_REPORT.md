# GAME25 | Raport etapu 7

Bunt na Statku działa jako piąta konkurencja, z pięcioma rundami, prywatnym wyborem wypraw i statków oraz limitem dwóch kart buntu. Serwer przydziela 15 miejsc kapitańskich, pilnuje kompletu decyzji po upływie zegara i rozlicza łupy dokładnie. Załogi i decyzje są jawne od odpowiednich faz. Finał obejmuje klasyfikację, trzy ciekawostki oraz historię rund na telefonie. W pokoju testowym administrator może wyznaczyć uczestnikowi miejsce pierwszego kapitana w wybranej rundzie.

Jeśli żaden statek nie wypływa albo wszystkie wypływające statki mają wyłącznie automatycznie lojalne załogi, po pokazie załóg gra przechodzi prosto do wyników. Statystyki z zerowym rekordem mają komunikat wyjaśniający. Kolejne odsłony konkurencji korzystają z odrębnych instancji, a księga uwzględnia każde rozliczenie raz.

W Środkowym Wyścigu podczas zasad wzmocniono pryiwatne ujawnenie sojusznika. Plansza rozdziela pole, punkty za miejsce i bieżący rekord punktowy. Jasny pas pokazuje środkowe miejsca, nawet gdy z powodu rozległego remisu najwyższe punkty ma inna pozycja.

## Balans

Model wykonał 1200 gier dla 14 osób i po 350 dla 12, 13 i 15 osób. Zachowania obejmują różne poziomy ryzyka, oszczędzanie kart i skoordynowany wybór wyprawy. W modelu decyzje w tej samej fazie nie korzystają z cudzych tajnych wyborów. [Surowe wyniki](../test-results/stage-7/mutiny-balance.json)

| Wyprawa, 14 osób | Liczba wyborów | Wypłynięcia | Średni łup całej załogi na zgłoszony statek |
| --- | ---: | ---: | ---: |
| Bezpieczne Wody | 6597 (36,7%) | 71,9% | 3,80 pkt |
| Wyspa Skarbów | 7233 (40,2%) | 71,7% | 11,65 pkt |
| Przeklęta Wyspa | 4170 (23,2%) | 12,0% | 4,00 pkt |

Przy 14 osobach 42,1% statków nie wypłynęło. Z 6595 rozpoczętych buntów 1054 się udały (16,0%), a 5541 zostało stłumionych. Na 3833 statkach wyprawa zakończyła się bez buntu. Wśród marynarzy na wypływających statkach przeciętny łup wyniósł 2,50 pkt przy lojalności i 1,43 pkt przy buncie. Kapitan uzyskał średnio 1,30 pkt na rundę, a marynarz 1,55 pkt, z uwzględnieniem niedoszłych wypraw. Gracze będący kapitanem raz zdobyli średnio 7,52 pkt na grę i wygrywali lub współwygrywali w 8,5% przypadków. Przy dwóch nominacjach wskaźniki wyniosły 7,31 pkt i 8,2%.

W mieszance 14-osobowej najwyżej wypadła strategia oszczędzająca karty do rund 4–5 i preferująca wyprawę z progiem 5 (10,07 pkt, 22,5% pierwszych miejsc z remisami). Współpraca osiągnęła 9,32 pkt, a profil ryzykowny 4,56 pkt. W całej próbie 14-osobowej 73,9% uczestników skończyło z wynikiem poniżej 10 pkt, a maksimum wyniosło 26,67 pkt. Remisy na pierwszym miejscu wystąpiły w 15,5% gier. Dla 12, 13 i 15 osób było to odpowiednio 22,3%, 23,1% i 16,3%. Odsetek niedoszłych wypraw spadł z 54,9% przy 12 osobach do 37,2% przy 15.

Wyspa Skarbów miała w tym modelu ponad dwukrotnie wyższą oczekiwaną wypłatę na zgłoszenie od każdej z pozostałych wypraw. Gdyby potwierdziły to rozgrywki ludzi, konkretna hipoteza do porównania to obniżenie jej skarbu z 20 do 16 pkt przy progu 5 osób. Wynik modelu zależy też od preferencji i skuteczności koalicji. Rozgrywka serwerowa stosuje zaakceptowane wartości 6/20/42.

## Sprawdzenia i wdrożenie

- Migracja `20261203003300_mutiny.sql` jest w `game25-dev`. Historia zawiera 33 zgodne wersje, a ponowny dry-run jest pusty. Skrót 84 wcześniejszych zapisów księgi z sześciu instancji był identyczny przed i po wdrożeniu (`816e1b3d76487e3253c9ae5025f3db90`).
- Obie prywatne tabele mają RLS, bez prawa SELECT dla `anon` i `authenticated` i bez publikacji surowych danych w Realtime. Cron działał co 2 s i miał pięć ostatnich wywołań zakończonych sukcesem.
- Vitest zaliczył 123 testy. Przeszły też lint, typecheck oraz build. Testy SQL pokrywają losowanie w składach 12–15, dwa pełne rozegrania w tym samym turnieju, prywatność, odzyskanie sesji, wszystkie rozliczenia i wyczerpanie kart.
- Lokalne testy Playwright objęły pełne pięć rund przy 15 osobach, TV 1160 × 650, 1280 × 720 i 1920 × 1080, telefon 360, 390 i 430 px oraz przypadek nierównego toru i remisu w Środkowym Wyścigu. Sześć podstawowych testów przeglądarkowych także przeszło.
- Próba live z jednym graczem i 13 botami przeszła pięć rund przy zamkniętym panelu, z ruchem człowieka po 00:00. Wyszły wszystkie cztery rodzaje zdarzeń statku. TV odebrał 120 powiadomień Realtime. Sekwencja od pierwszej rundy przez ranking i sprawdzenie powtórki trwała 151,9 s. [Pomiary](../test-results/stage-7-live/live-game25-dev-etap-7-·-Bunt-na-Statku-1-13-botów/bunt-na-statku.json)
- Próba live z 14 odrębnymi sesjami Auth również przeszła pięć rund. Sprawdziła tajność wypraw i buntów, ponowienie zapisu rekrutacji, trzy identyczne wyprawy bez wypłynięcia, rozliczenie rankingu i utworzenie kolejnej instancji. TV odebrał 250 powiadomień Realtime. Sekwencja trwała 67,9 s. W obu próbach użyto istniejących kont gości. [Pomiary](../test-results/stage-7-live-humans/live-game25-dev-etap-7-·-B-fbbc8-tatku-14-niezależnych-sesji/bunt-na-statku.json)

## Pliki i ręczna próba

Logika decyzji i rozliczeń jest w migracji `033`, typy i konfiguracja w `src/domain/mutiny.ts`, TV i finał w `src/ui/MutinyPresentation.tsx`, telefon w `src/views/MutinyControls.tsx`. Panel korzysta ze wspólnego silnika i księgi. Symulator uruchamia `node scripts/simulate-mutiny.ts`. Weryfikacja obejmuje `supabase/mutiny.test.ts` oraz testy lokalne i live w `e2e/`. Dwie poprawki Wyścigu są w `src/ui/RacePresentation.tsx` i stylach.

Uruchom `npm.cmd run dev`, utwórz pokój testowy, dołącz z osobnego profilu, uzupełnij skład botami i wybierz **Bunt na Statku**. W ustawieniach testera możesz wskazać swoją rundę jako kapitan. Po pięciu rundach otwórz historię na telefonie i zakończ podsumowanie z panelu. Wygląd i efekty dźwiękowe sprawdzono w Chromium. Do próby na docelowym sprzęcie pozostają czytelność z odległości i głośność TV. [Instrukcja uruchomienia](../README.md#bunt-na-statku-z-13-botami)
