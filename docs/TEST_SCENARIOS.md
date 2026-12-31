# GAME25 | Testy i symulacje

Lokalne testy obejmują poczekalnię, Mniejszość, Targ, zegary, dźwięk i trzy widoki. Osobne scenariusze Playwright używają deweloperskiego Supabase. Wyniki opisują [raport odporności](RESILIENCE_REPORT.md) i [raport etapu 4](STAGE4_REPORT.md).

## Fundament i bezpieczeństwo

- Build, typecheck, unit tests po każdym etapie; repo z lockfile, bez sekretów.
- 12, 13, 14, 15 niezależnych sesji graczy + admin + TV. Każda sesja odczytuje właściwe dane, nie dane innych graczy. Bezpośrednie próby API i Realtime, nie tylko kliknięcia UI: gracz nie może czytać cudzych sekretów, zmieniać punktów, podszywać się pod innego gracza ani sterować fazą; TV i admin nie czytają tajemnic.
- Kod dostępu błędny, ponowne wejście, rate limiting, odświeżenie, utrata Wi-Fi, dwie karty tej samej sesji, zamknięcie laptopa/okna, ponowne logowanie. Dane zostają.
- Równoczesne decyzje, podwójny klik, ponowienie requestu, opóźnienie i duplikat odpowiedzi, zamknięcie fazy podczas wysyłania, awaria pomiędzy zapisem akcji i odpowiedzią. Brak podwójnych rozliczeń.
- Serwer po terminie przełącza fazy czasowe. Fazy decyzji czekają na komplet także przy zerze, bez pauzy awaryjnej. Sprawdzić brak wszystkich decyzji, 13 z 14, wznowienie po kilku minutach, zamknięcie przed upływem czasu po komplecie oraz potwierdzone zamknięcie awaryjne. Pauza przy opóźnieniu automatu o co najmniej 30 s dotyczy negocjacji.

## Odporność urządzeń i automatu

- Odłącz klienta przed zapisem głosu i powtórz próbę z utratą samej odpowiedzi po zapisie. Po powrocie głos jest potwierdzony wyłącznie wtedy, gdy istnieje na serwerze. W kolejnej rundzie przycisk potwierdzenia wymaga nowego wyboru. Wstrzymaj odpowiedź dla starej fazy i sprawdź, czy po wznowieniu nie zastąpi aktualnej.
- Odśwież telefon i TV w trakcie kolejnych faz. Otwórz ustawienia podczas biegnącego zegara. Uśpij kartę, wróć po zmianie rundy i sprawdź czas względem serwera. Powtórz próbę w dwóch kartach oraz po ponownym otwarciu z zapisaną sesją.
- Przenieś dostęp na inną sesję. Powtórz odczyt kodu i głos po przeniesieniu na poprzedniej sesji. Zapisany głos, wpis uczestnika i klasyfikacja należą nadal do tej samej osoby.
- Odłącz uczestnika, administratora oraz TV równocześnie. Po powrocie porównaj fazę i wyniki z bazą. Próby awarii rozliczenia wykonuj lokalnie. Błąd ujawnienia lub zapisu księgi musi zachować istniejące decyzje bez częściowego rozliczenia. Po usunięciu przyczyny ponowienie ma zaksięgować wynik raz.
- Dowolna kolejność, pominięcie gry, anulowanie, wcześniejsze zakończenie, trial bez punktów, wycofanie i dodanie między grami, nieprzeliczanie historii. Ranking po ukończonej grze, nie aktualizuje się w trakcie. Recovery bez wycieku tajemnic.

### Poczekalnia i rejestracja

- Zeskanowanie rzeczywistego QR i wpisanie kodu pokoju prowadzą do tego samego turnieju. QR wskazuje adres sieci lokalnej. Po zamknięciu rejestracji znika, a serwer odrzuca nowe dołączenia. Start zamyka rejestrację, w trakcie przerwy administrator może ją otworzyć ponownie.
- Przy składach 12, 13, 14 i 15 uczestników każda sesja ma oddzielny wpis. Jednoczesne rejestracje i przywracanie nie przekraczają 15 aktywnych. Wieloklik i ponowienie zachowują jeden wpis. Sprawdzić tę samą nazwę z inną wielkością liter, wielokrotnymi odstępami i inną reprezentacją znaków Unicode.
- Próba na osobnych sesjach administratora, telefonu i TV. Sprawdzić powrót po odświeżeniu, utratę sieci, wygaśnięcie statusu online oraz ponowną synchronizację. Sprawdzić dostęp do tabeli powiadomień i jej zdarzeń Realtime dla nieuprawnionej i unieważnionej sesji.
- Odzyskanie na drugim urządzeniu zachowuje identyfikator, wymienia kod i odbiera dostęp poprzedniej sesji. Sprawdzić ponowienie odzyskania, wykorzystanie poprzedniego kodu, przekroczenie limitu prób oraz reset przez administratora.
- Lokalny Vitest wykonuje wersjonowane migracje na PostgreSQL w PGlite i sprawdza SQL, uprawnienia oraz wartości projekcji. Playwright live na osobnym projekcie Supabase sprawdza Auth, Realtime i równoległe żądania REST.

## Mechaniki

- Mniejszość: wszystkie 2511 rozkładów przy 12–15 uczestnikach, w tym brakujące głosy. Pięć rund, trwała tajność kolorów w obu historycznych wariantach konfiguracji i w historii RPC, próba, rozliczenie wcześniejsze, anulowanie, pauza, głosy po terminie i zgodność punktacji. Sprawdzić automat dla 14 sesji oraz dla gracza z 13 botami po zamknięciu `/admin`.
- Targ: przydział dla 12–15 osób, zero i 5 zł, remisy oraz ułamki, jeden lub zero sprzedawców, brak oferty i równoległy zapis cen. Sprawdzić wielokrotne użycie SEKRETU na tym samym rynku, ukrycie cen i autorów przed pełnym ujawnieniem, utratę odpowiedzi przy ZMIANIE, zmianę przy serwerowym terminie, historię składów i wspólny darmowy limit zdolności.
- Nagroda Targu: oczekiwanie po terminie, przeniesienie dostępu, zakaz samonagrodzenia, rezygnacja, jednomyślność i różne decyzje po remisie. Sprawdzić pominięcie wyboru, gdy wygrywają wszyscy. Nagroda zmienia tylko punkty rankingowe.
- Targ 4.1. Sprawdź TV w 1280 × 720 i 1920 × 1080 przy 15 sprzedawcach na jednym rynku i 30 ofertach łącznie. Wszystkich sprzedawców widać jednocześnie. W fazie cen lista zawiera wyłącznie oczekujących. Dwie ZMIANY w ostatniej sekundzie pozostają widoczne na początku ustalania cen. Test zapisuje zrzuty widoków.
- Dźwięk TV. Sprawdź włączanie gestem, ręczny odsłuch każdego efektu, odliczanie po terminie serwera, brak dźwięku przy tajnej decyzji, odświeżenie i powrót po rozłączeniu. Playwright mierzy częstotliwość i amplitudę sygnału dołączonego do rzeczywistego wyjścia Web Audio podczas ZMIANY, także na przejściu między fazami.
- Dyktator. Testuj role dla 12–15 osób, tajność kart i głosów, dwie porażki rządu, obowiązek zatwierdzenia karty przez jej właściciela, ujawnienie skazania i odrzucenie nominacji z dodaniem 60 s. W finale sprawdź unikalne pierwsze miejsce w głosach Demokratów oraz remis. Rozliczenie obejmuje wyniki ujemne, limity zdolności i jednokrotną księgę.
- Dyktator 5.1. Sprawdź +1 pkt dla Agenta przy zwycięstwie Demokratów, +2 i −1 pkt za skuteczne trafienia, 0 pkt przy ochronie oraz wyłączenie głosu Agenta z finałowego rozstrzygnięcia. Porównaj historyczną klasyfikację przed i po migracji. Sprawdź domyślny wariant B i maskowanie Dyktatora w obu wariantach.
- Dyktator 5.2. Sprawdź nominację przed i po 00:00, zakaz głosowania przez członków rządu przez RPC i progi 5/10, 6/11, 6/12, 7/13. Porównaj tajne i ogłoszone skazanie, zawinięcie kolejki oraz prawo aktualnego rządu do dokończenia decyzji. Zasymuluj utratę odpowiedzi na śledztwo, odzyskaj historię i sprawdź wybór do odrzucenia po obu stronach rządu. Zmierz układy 360, 390 i 430 px oraz TV 1280 × 720 i 1920 × 1080 z dziewięcioma rundami i piętnastoma nazwami. Pozostaw finał bez administratora, po czym ręcznie zakończ podsumowanie i porównaj księgę oraz ranking.
- Dyktator 5.3. Przetestuj wszystkie role w pokoju z 13 botami oraz wybór człowieka z dalszego miejsca rejestracji i rankingu. Sprawdź odrzucenie testowych ustawień w zwykłym pokoju. Dla każdej konkurencji przetestuj pomijanie czasu z automatycznym powodem, niezależnie od awaryjnego zamykania decyzji. Porównaj układ 1280 × 720, 1920 × 1080 i 1160 × 650 przy długich nazwach. W finale sprawdź dziewięć rund, 15 ról, 13 ataków Agenta, dziewięć śledztw i komplet grup kart. Sprawdź fazę wskazywania, widoczność prywatnych danych i zapis pojedynczego rozliczenia.
- Dyktator 6. Sprawdź równoczesne żądania Agenta, odnowienie dopiero w kolejnej rundzie i zużycie przy ochronie. Przetestuj finał z prawidłowym wskazaniem, błędnym wskazaniem, remisem i brakiem ważnych głosów. Wyniki są zbiorcze i dostępne po rozstrzygnięciu.
- Środkowy Wyścig. Dla 12–15 osób sprawdź permutację sojuszy bez jedno- i dwuelementowych cykli, komplet kart oraz tabele punktów. Przetestuj masowe przesunięcie jednego gracza, anulujące się ruchy, remisy pozycji i klasyfikacji, prywatność oraz nienaruszalność zatwierdzenia po ponowieniu lub odzyskaniu sesji. Awaryjne skrócenie wymaga kompletu ruchów. Sprawdź finał TV 1280 × 720, 1920 × 1080 i 1160 × 650 oraz kontroler 360, 390 i 430 px.
- Środkowy Wyścig 6.1. Sprawdź ujawnienie własnego sojusznika w trakcie zasad, gotowość kart od startu rundy i możliwość decyzji po 00:00. Porównaj znaczniki przy remisie, tor całkowicie po jednej stronie zera i jednoczesne przejście przy zmianie skali. Zweryfikuj współrekordy, oba warianty zastępcze Plot twist, moment publikacji ciekawostek i automatyczny powrót po ręcznym zamknięciu podsumowania.
- Powtórki i panel. Zakończ każdą grę i przygotuj ją ponownie. Zweryfikuj nowy identyfikator, pusty stan nowych decyzji, zachowaną historię oraz sumowanie księgi. Przełącz pokój, porównaj kod, odczyt QR, link TV, uczestników, sterowanie i rejestrację, po czym odśwież panel.
- Ranking: pozycje i remisy dla 12-15 graczy, wszyscy remisują => 5 na osobę, pierwszy 10 ostatni 0 bez remisów, stabilne liczenie i brak ponownego księgowania, kary, brak rankingu prognozowanego.

## Symulacje i próby

Interaktywny tryb testowy sprawdza skład 1 + 11 oraz 1 + 13, pięć rzeczywistych rund w trzech widokach, opóźnione głosowanie, ujawnienie i podium. Osobne testy SQL sprawdzają odmowę w zwykłym turnieju, limit miejsc, pauzę, ponowienie obsługi kolejki, prywatność planowanych decyzji, archiwizację po resecie i brak dodatkowych kont Auth dla botów.

Oddzielne testy deterministyczne oraz symulacje z zapisanym seedem, rozkłady zachowań (lojalność, zdrada, ostrożność, agresja, koalicja, oportunizm). Raportuj założenia, wyniki, wrażliwość parametrów i strategie dominujące. Nie utożsamiaj botów z ludzkimi negocjacjami. Test na prawdziwych telefonach i TV, choćby kilka osób. Przed wydarzeniem próba pełnego turnieju, przegląd kodu przez znajomego, awaryjne procedury i lista gier działających stabilnie.

Próby live etapu 6 korzystają z izolowanych pokojów i ponownie używają sesji gości. Obejmują wyścig przy 14 niezależnych sesjach Auth oraz przy jednym człowieku i 13 botach, zamknięcie panelu, odświeżenie telefonu i TV, ręczne zamknięcie podsumowania i automatyczny powrót. W wariancie wielosesyjnym przed i po wyścigu rozgrywa się Mniejszość. [Raport etapu 6](STAGE6_REPORT.md)
