# GAME25 | Game design V1

Pięć wdrożonych konkurencji. Gry są niezależne, bez eliminacji uczestników, z negocjacjami na żywo, tajnymi decyzjami w telefonach i automatycznym rozliczaniem. Umowy ustne nie są wiążące. Proponowana wspólna reguła rozmów pozostawia prywatne ekrany poza dyskusją o prawdomówności.

## 1. Mniejszość

Każdy uprawniony gracz wybiera drużynę czerwoną, niebieską lub zieloną. W każdej rundzie można zmienić drużynę. W automatycznej wersji runda łączy rozmowy z tajnym głosowaniem od pierwszej sekundy. Zatwierdzony głos jest ostateczny. Wygrywa jedyna najmniejsza niepusta drużyna, jeżeli głosy rozłożyły się na przynajmniej dwie drużyny. Remis najmniejszych drużyn i jednogłośność dają zero punktów. Nikt nie odpada.

Domyślnie pięć rund. Każdy członek zwycięskiej drużyny otrzymuje `max(1, floor(N / 3) - M + 1)`, gdzie `N` jest liczbą ważnych głosów, a `M` liczebnością zwycięskiej drużyny. Przy 14 ważnych głosach mniejszość jedno-, dwu-, trzy- i czteroosobowa otrzymuje odpowiednio 4, 3, 2 i 1 punkt na osobę. Rozkład `13:0:1` daje zielonej drużynie 4 punkty na osobę, a `1:12:1` nie daje punktów. Suma punktów z właściwych rund decyduje o klasyfikacji konkurencji.

Po ujawnieniu rundy wszyscy widzą liczebności trzech drużyn, zwycięską drużynę i punkty na osobę. Indywidualne wybory kolorów pozostają tajne przez cały turniej, po zakończeniu konkurencji i w historii. Po rozliczeniu serwer udostępnia końcową klasyfikację i punkty.

Automat czeka na komplet głosów również po 00:00 i ujawnia rundę, gdy wszyscy zagłosują. Awaryjne zamknięcie pomija brakujące decyzje i wymaga uzasadnienia administratora. Domyślne czasy to 20 sekund wprowadzenia, 180 wspólnych rozmów i głosowania, 15 wyników rundy i 30 końcowej klasyfikacji. Wcześniejsze rozliczenie jest możliwe po pełnej, ujawnionej rundzie właściwej z podaniem powodu. Próba nie wlicza się do punktacji.

## 2. Targ V2

Targ rozgrywa 12–15 uczestników przez domyślnie pięć rund. Każdy dostaje dwa produkty. Rynki to jabłka, banany, truskawki, winogrona, arbuzy i ananasy. Przydział jest jawny. Serwer tasuje owoce i uczestników, a z 15 możliwych par pomija rozłączne pary w liczbie 3, 2, 1 lub 0. Daje to odpowiednio sześć rynków po cztery osoby, cztery po cztery i dwa po pięć, dwa po cztery i cztery po pięć albo sześć po pięć. Przy 14 osobach osiem ma po jednym rynku czteroosobowym, a sześć handluje wyłącznie na rynkach pięcioosobowych.

Uczestnik zatwierdza tajnie obie ceny w jednej decyzji. Cena wynosi od 0,00 do 5,00 zł co 0,10 zł. Każdy rynek wycenia się jako najniższą ważną cenę razy faktyczną liczbę przypisanych sprzedawców. Najtańsi dzielą tę kwotę po równo. Cena zero jest ważna i daje rynek wart zero. Brak oferty przy awaryjnym zamknięciu pomija się przy szukaniu minimum, a rynek bez ważnych ofert nie generuje przychodu. Skład rynku zamraża się przy przejściu od negocjacji do cen.

Cena jest całkowitą liczbą kroków 0,10 zł. Rozliczenie używa 360 360 jednostek za krok ceny, czyli wspólnej wielokrotności liczby zwycięzców od 1 do 15. Zaokrąglenie do groszy dotyczy wyłącznie prezentacji. Suma właściwych rund wyznacza miejsce. Rezultaty zachowują skład sprzedawców i ceny z czasu danej rundy.

Uczestnik widzi wynik bieżącej rundy przez czas jej ujawniania. W kolejnej rundzie sam pamięta wcześniejsze ustalenia i ceny. W finale może sprawdzić szczegóły wcześniej utajnionych rynków.

### Zdolności

Uczestnik może raz wybrać SEKRET albo ZMIANĘ, bez kosztu. Rundę próbną rozlicza się oddzielnie. Po próbie przywraca się pierwotny przydział i dostępność zdolności, a zarobki z próby pozostają w historii bez wpływu na klasyfikację.

- **ZMIANA** zastępuje posiadany produkt innym w trakcie negocjacji. Serwer stosuje serwerowy termin negocjacji do momentu zapisu. Zmiana jest natychmiast publiczna i trwa do końca gry. Po zmianie początkowa unikalność par i balans nie obowiązują.
- **SEKRET** można wybrać razem z cenami dla dowolnego rynku. Wielu uczestników może niezależnie wybrać ten sam rynek i każdy zużywa własną zdolność. Ujawnienie rundy pokazuje wyłącznie fakt utajnienia tego rynku. Zarobki, ceny, zwycięzcy i autorzy SEKRETU pojawiają się w pełnym ujawnieniu po ostatniej rundzie. Pozostałe rynki są jawne od wyniku rundy. Suma zarobków i klasyfikacja są prezentowane po pełnym ujawnieniu, bez względu na użycie zdolności.

### Nagroda zwycięzcy

Po ujawnieniu pełnych wyników każdy zwycięzca wskazuje jedną osobę spoza grupy pierwszego miejsca albo świadomie rezygnuje. Po remisie nagroda wymaga jednomyślnego wskazania jednej osoby. Każdy zwycięzca otrzymuje 10 punktów, a nagrodzony otrzymuje 10 zamiast standardowych punktów. Nagroda nie zmienia miejsca ani zarobków. Gdy wszyscy remisują, pomija się wybór. Wymagane decyzje są tajne, aż uprawnieni zakończą wybór. Rekordy księgi powstają po rozstrzygnięciu nagrody. Podczas wyboru administrator może wstrzymać, wznowić albo anulować konkurencję. Brak decyzji zwycięzcy pozostawia wybór otwarty.

Przebieg to wprowadzenie i przydział (20 s), w każdej rundzie negocjacje (300 s), ceny (60 s) i wyniki (25 s), następnie klasyfikacja i pełne ujawnienie SEKRETÓW (60 s), wybór nagrody (60 s), prezentacja nagrody (15 s) i klasyfikacja z ostatecznymi punktami (60 s). Czasy oraz liczbę rund ustala administrator przed startem.

## 3. Dyktator

Domyślne czasy to 30 s wprowadzenia, 30 s poznania roli, 240 s wspólnych negocjacji i nominacji, 60 s głosowania, po 45 s na decyzje o kartach Lidera i Zastępcy, 10 s wyniku głosowania, 15 s prezentacji ustawy, 240 s finałowych negocjacji i 60 s na wskazanie Dyktatora.

| Rola | 12 | 13 | 14 | 15 |
|---|---:|---:|---:|---:|
| Demokrata | 5 | 6 | 6 | 7 |
| Detektyw | 1 | 1 | 1 | 1 |
| Lekarz | 1 | 1 | 1 | 1 |
| Faszysta Polityk | 2 | 2 | 2 | 2 |
| Faszysta | 0 | 0 | 1 | 1 |
| Dyktator | 1 | 1 | 1 | 1 |
| Agent Specjalny | 1 | 1 | 1 | 1 |
| Szaleniec | 1 | 1 | 1 | 1 |

Serwer losuje role. Politycy i zwykły Faszysta znają swoją frakcję. Dyktator, Demokraci i Neutralni zaczynają z wiedzą o własnej roli. Skazanie dotyczy przyszłych funkcji rządowych. Skazani zachowują prawo do głosowania, negocjacji, używania zdolności i zdobywania punktów.

### Rząd i talia

Kolejka Liderów wynika z rankingu z momentu rozpoczęcia. Remisy rozstrzyga jednorazowe losowanie. Serwer przy każdym obsadzeniu funkcji pomija skazanych, zachowując miejsca pozostałych. Gdy nadejdzie kolej osoby z jeszcze nieogłoszonym skazaniem, serwer ogłasza skazanie i przechodzi do następnej osoby.

Lider może zatwierdzić Zastępcę od początku negocjacji. Zapis nominacji otwiera głosowanie w tej samej transakcji. Po upływie zegara gra czeka na Lidera przy 00:00. Kandydat musi być spoza poprzedniego zatwierdzonego rządu i mieć prawo do funkcji. Po losowej ustawie ograniczenie poprzedniego rządu wygasa. Po dwóch odrzuceniach wchodzi kolejna karta z talii. Awaryjne pominięcie Lidera nie zwiększa licznika.

W proponowanym rządzie Lider i Zastępca nie głosują. Przy 12, 13, 14 i 15 uczestnikach komplety wynoszą 10, 11, 12 i 13 głosów, a progi zatwierdzenia to odpowiednio 5, 6, 6 i 7 głosów ZA. Remis zatwierdza rząd. Awaryjne zamknięcie bez ważnych głosów odrzuca rząd.

Talia ma 10 niebieskich i 20 czerwonych ustaw. Serwer tasuje ją przy starcie i używa kolejnych kart. Lider odrzuca jedną z trzech kart, a Zastępca odrzuca jedną z pozostałych dwóch. Trzecia karta staje się ustawą. Karty obu osób i odrzucenia ujawniają się w finale. Indywidualne głosy pozostają tajne. W historycznych wersjach 1 i 2 Zastępca wskazywał kartę do uchwalenia, a obie funkcje rządowe głosowały.

### Zdolności

- Detektyw sprawdza jedną nową osobę na rundę. Domyślny wariant B pokazuje rolę. W ustawieniach zaawansowanych można wybrać wariant A, który rozróżnia członków Demokratów od pozostałych. W obu Dyktator wygląda jak Demokrata.
- Lekarz chroni jedną osobę, także siebie, do końca rundy. Ochrona zaczyna działać w momencie zapisu. Blokuje wszystkie późniejsze ataki w tej rundzie.
- Każdy Polityk ma jeden atak, także jeśli ochrona go zablokuje. Politycy muszą wybrać różne cele. Skazanie działa od zapisu i pojawia się publicznie po 45–90 sekundach. Jeśli wcześniej nadejdzie kolej skazanego na Lidera, ujawnia się skazanie i kolejka pomija uczestnika.
- Aktualny Lider oraz Zastępca, którego głosowanie już się rozpoczęło, mogą dokończyć bieżącą próbę. Przy kolizji z nominacją sprzed głosowania gra ujawnia skazanie, anuluje nominację i przywraca negocjacje z dodatkowym czasem 60 sekund. Lider i licznik odrzuconych rządów pozostają takie same. Publiczny komunikat pomija sprawcę.
- Od wersji 4 Agent może zaatakować raz na rundę. Atak zablokowany przez Lekarza zużywa zdolność. Odrzucenie rządu nie odnawia zdolności, a niewykorzystany atak przepada z końcem rundy. Każdą inną osobę można zaatakować najwyżej raz w całej grze. Skuteczne trafienie Polityka lub zwykłego Faszysty daje +2 pkt. Inne skuteczne trafienia, także na Dyktatora, dają −1 pkt, a ataki zablokowane przez Lekarza 0 pkt. Do sumy ataków dochodzi +1 pkt za zwycięstwo Demokratów. Agent poznaje wynik ataków w finale. Jako Neutralny nie wpływa swoim głosem na finałowe rozstrzygnięcie. Rozpoczęte instancje wersji 1–3 zachowują własne reguły.
- Szaleniec dostaje punkty od pierwszego skutecznego ataku Polityka albo Agenta. Wynik wynosi max(0, 7 − numer rundy ataku). Datę publicznego skazania pomija się przy punktacji.

### Zwycięstwo i finał

Pięć niebieskich ustaw daje Demokratom zwycięstwo. Po pięciu czerwonych wszyscy wskazują jednego uczestnika. Liczą się głosy Demokratów, Detektywa i Lekarza. Demokraci wygrywają, jeśli Dyktator ma samodzielnie najwięcej ważnych głosów. Faszyści wygrywają przy remisie lub błędnym wskazaniu. Wygrana daje każdemu Demokracie 3 pkt lub każdemu Faszyscie 4 pkt. Neutralni zachowują własne wyniki. Klasyfikacja uwzględnia wyniki ujemne i przelicza remisy według wspólnej średniej punktów za miejsca.

Finał ogłasza frakcję i ujawnia Dyktatora. Jeżeli doszło do głosowania finałowego, TV pokazuje zbiorcze liczby ważnych głosów, najwyższy wynik, ewentualny remis i przyczynę zwycięstwa, w tym brak ważnych głosów po awaryjnym zamknięciu. Podsumowanie zachowuje te dane bez indywidualnych głosów. Wspólne podsumowanie ról oraz wszystkich rund pozostaje otwarte do decyzji administratora. Telefon umożliwia przegląd skutków zdolności według graczy i ról. Administratorskie zakończenie podsumowania pokazuje klasyfikację gry, po której następuje powrót do lobby i ranking generalny. Zegar decyzji czeka na komplet. Po odzyskaniu sesji Lider lub Zastępca odzyskuje dostęp do własnych kart.


## 4. Środkowy Wyścig

Gra 12–15 uczestników trwa dokładnie sześć rund. Wszyscy zaczynają na pozycji 0. Tor ma całkowite pozycje, również ujemne, bez mety i granic. Celem jest środek aktualnej stawki. Każdy dostaje dokładnie jednego tajnego sojusznika i sam jest sojusznikiem dokładnie jednej osoby. Serwer losuje permutację bez przypisań do siebie i bez wzajemnych par. Gracz poznaje tylko swojego sojusznika.

Każdy dostaje sześć jednorazowych kart: ruch własny o 1, 2 i 3 oraz ruch innej osoby o 1, 2 i 3. W każdej rundzie wybiera jedną niewykorzystaną kartę, kierunek, a dla ruchu cudzego także innego uczestnika. Zatwierdzony ruch jest nieodwracalny. Po komplecie decyzji serwer sumuje wszystkie przesunięcia każdej osoby jednocześnie. Wiele osób może w tej samej rundzie wskazać tego samego uczestnika.

Od wersji 2 pierwsze 30 s łączy zasady z prywatnym ujawnieniem sojusznika i dostępnych kart. Administrator może wcześniej zakończyć prezentację. Każda runda od razu pozwala zatwierdzić ruch i ma wspólny, domyślnie 180-sekundowy czas na rozmowy i decyzje. Komplet ruchów od razu uruchamia rozliczenie. Po 00:00 gra nadal czeka na brakujące decyzje. Brak ruchu wymaga oczekiwania, odzyskania sesji lub anulowania konkurencji przez administratora. Czasy są konfigurowalne przed rozpoczęciem.

Po każdej rundzie publiczne są pozycje, kolejność i łączna zmiana pozycji. Autorzy ruchów, pozostałe karty i sojusze pozostają prywatne podczas rozgrywki. Po szóstej rundzie TV pokazuje końcowy tor, wspólną klasyfikację z sojusznikami i zwycięzcami oraz ciekawostki. Trwałe podsumowanie pozwala wrócić do klasyfikacji, a telefon udostępnia pełną historię ruchów. Pokaz punktów rankingowych następuje po ręcznym zakończeniu podsumowania.

**Na celowniku** liczy użyte karty wymierzone w uczestnika przez innych, także znoszące się ruchy. **Niewzruszony** liczy sumę bezwzględnych ruchów netto w każdej z sześciu rund. **Plot twist** wskazuje największy awans z hipotetycznej klasyfikacji po piątej rundzie do końcowej, z uwzględnieniem sojuszników. Gdy nikt nie awansował, pokazuje największą zmianę pozycji w szóstej rundzie, a przy samych zerach największą zmianę netto w pojedynczej rundzie całej gry. Rekordy są współdzielone przy remisie i pozostają bez wpływu na punktację.

### Punktacja

| Uczestnicy | Punkty od pierwszego do ostatniego miejsca |
| --- | --- |
| 12 | 0, 1, 2, 4, 7, 10, 10, 7, 4, 2, 1, 0 |
| 13 | 0, 1, 2, 3, 5, 7, 10, 7, 5, 3, 2, 1, 0 |
| 14 | 0, 1, 2, 3, 5, 7, 10, 10, 7, 5, 3, 2, 1, 0 |
| 15 | 0, 1, 2, 3, 4, 5, 7, 10, 7, 5, 4, 3, 2, 1, 0 |

Przy jednakowej pozycji każda osoba dostaje dokładną średnią punktów za zajmowane miejsca. Wynik uczestnika to punkty za własną pozycję i za pozycję sojusznika, bez doliczania wyniku sojusznika z jego własnego sojuszu. Klasyfikacja stosuje wspólne zasady przeliczenia na ranking 0–10 pkt z uśrednianiem miejsc przy remisie.

## 5. Bunt na Statku

Pięć rund z trzema kapitanami w każdej. Każdy z 12–15 uczestników jest kapitanem raz albo dwa razy. Kapitan należy do własnego statku. Wybory wypraw są tajne do kompletu decyzji kapitanów.

| Wyprawa | Minimalna załoga z kapitanem | Skarb |
| --- | ---: | ---: |
| Bezpieczne Wody | 3 | 6 pkt |
| Wyspa Skarbów | 5 | 20 pkt |
| Przeklęta Wyspa | 7 | 42 pkt |

Marynarze wybierają statek bez limitu miejsc i z ukrytym składem do kompletu decyzji. Statek z za małą załogą daje wszystkim 0 pkt. Po wypłynięciu marynarz zostaje lojalny lub zużywa jedną z dwóch kart buntu. Kapitanowie oraz marynarze bez kart nie oddają głosu. Więcej niż połowa całej załogi, z kapitanem w mianowniku, przejmuje skarb i dzieli go wyłącznie między buntowników. Gdy bunt się nie uda, buntownicy dostają 0 pkt, a pozostałe osoby zachowują udział liczony dla pełnego składu. Bez buntu każdy dostaje normalny udział.

Domyślne czasy to 30 s zasad, 30 s wyboru wypraw, 180 s rekrutacji, 10 s ujawnienia załóg, 120 s wyboru lojalności i 20 s wyników rundy. Przy 00:00 decyzje pozostają otwarte. Brak uprawnionych do buntu pozwala przejść z ujawnienia załóg prosto do wyników. Wyniki ujawniają buntowników po każdej rundzie. Finał sumuje łupy i pokazuje ciekawostki oraz historię. Po ręcznym zakończeniu podsumowania gra pokazuje punkty rankingowe i wraca do lobby.
