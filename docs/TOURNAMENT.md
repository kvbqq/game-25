# GAME25 | Turniej

## Ustalenia

19 grudnia 2026, wstępnie start 16:00–17:00, 12–15 graczy, klasyfikacja indywidualna ze wspólnymi miejscami przy remisach, brak eliminacji z turnieju i z naszych gier. Uczestnicy korzystają z telefonów. Administrator steruje z laptopa i gra osobno na telefonie, a TV pokazuje publiczny obraz. W danej chwili działa najwyżej jedna konkurencja. Administrator może wybierać gry w dowolnej kolejności, powtarzać je i zakończyć turniej bez wymaganej liczby rozgrywek.

## Ranking

Telefon i TV pokazują oficjalny ranking w lobby oraz w finale. Po ostatniej rundzie pokazują klasyfikację konkurencji z punktami wewnętrznymi i zdobytymi punktami rankingowymi. Następnie automat wraca do lobby. Każde oficjalne rozegranie zwiększa licznik o jeden, także przy powtórzeniu tego samego modułu. Próby i anulowania nie zwiększają licznika. Ranking zachowuje wspólne miejsca.

Po **Zakończ turniej** TV pokazuje wielki finał. Pełny ranking pozostaje na ekranie po prezentacji. Pominięcie prezentacji z panelu od razu pokazuje klasyfikację i jest zapamiętane po odświeżeniu.

Przelicznik dla N uczestników i miejsca r to `10*(N-r)/(N-1)`. Remis daje średnią za wspólnie zajęte miejsca. Dla 14 graczy pierwsze miejsce bez remisu daje 10, ostatnie 0, a remis wszystkich w Mniejszości daje 5. Przy mniej niż dwóch sklasyfikowanych osobach przyznaje się 0. Zapis i sumowanie są dokładne, a widoki zaokrąglają do jednego miejsca po przecinku. Każda instancja ma własne ustawienia, historię i pojedyncze rozliczenie. Ranking sumuje punkty ze wszystkich zakończonych instancji. W Targu wszyscy zwycięzcy otrzymują po 10 punktów, a wybrana osoba spoza zwycięzców może otrzymać 10 zamiast standardowego wyniku. Nagroda nie zmienia miejsca ani zarobków.

## Sterowanie

Administrator wybiera i uruchamia konkurencję, a serwer prowadzi harmonogram rund i rozlicza wynik. Opcjonalna próba nie wpływa na punkty ani zasoby właściwej gry. Administrator może zatrzymać lub wznowić konkurencję, przedłużyć fazę, pominąć ją, wcześniej rozliczyć grę albo ją anulować. Pokazuje się gotowość, a powód anulowania lub skrócenia jest jawny.

Pauza zachowuje stan. Wcześniejsze rozliczenie Mniejszości i Targu wymaga pełnej rundy. Dyktator rozlicza się po warunku zwycięstwa. Standardowy ranking uwzględnia również ujemne wyniki wewnętrzne, a oficjalna wartość za konkurencję pozostaje w zakresie od 0 do 10. Przed rozstrzygnięciem administrator może anulować konkurencję bez jej punktów. Zakończenie turnieju wymaga rozliczenia albo anulowania aktywnej gry.

Uczestnicy mogą dowolnie długo omawiać końcowe podsumowanie Dyktatora, Środkowego Wyścigu i Buntu na Statku. Administrator może zamknąć kartę i wrócić później. Przycisk **Zakończ podsumowanie** uruchamia prezentację klasyfikacji, a jej zegar przywraca lobby. Środkowy Wyścig wymaga sześciu pełnych rund, a Bunt na Statku pięciu. Administrator może anulować grę przed rozstrzygnięciem lub poczekać na brakujące decyzje.

## Uczestnicy

Uczestnik dołącza samodzielnie po zeskanowaniu QR z TV lub wpisaniu kodu pokoju i podaniu unikalnego imienia albo pseudonimu. Cały turniej ma jeden kod pokoju i osobne kody odzyskiwania dla uczestników. Rejestrację otwiera administrator. Rozpoczęcie turnieju ją zamyka, a między konkurencjami administrator może ją otworzyć ponownie. Limit wynosi 15 aktywnych uczestników. Administrator może opcjonalnie dodać gracza i przekazać mu jednorazowy kod dostępu.

Identyfikator stały, nazwa, indywidualny kod do odzyskiwania sesji, status aktywny/wycofany, stan połączenia niezależny. Nie kasować danych ani wyników osoby wycofanej. Można dodać osobę między grami, startuje z 0 punktów. Powrót po rozłączeniu zachowuje rolę, akcje i zasoby. Wycofany nie jest zapisywany do następnej konkurencji. Wyniki zatwierdzonych gier nie są przeliczane po zmianie składu. Czy wycofany może wygrać turniej: propozycja tak, do zatwierdzenia. Rozgrywka przy mniej niż 12 aktywnych: nieudokumentowany balans, nie blokować zarządzania listą, przed startem kolejnej gry ostrzec i nie obiecywać wsparcia nieprzetestowanego składu.

Przy oddzielnym urządzeniu uczestnik odzyskuje własną sesję w tym samym pokoju. Przeniesienie zachowuje wpis uczestnika i unieważnia dostęp poprzedniej sesji. Można przywrócić wycofanego gracza, gdy jest wolne miejsce w limicie aktywnych.

Składy są stałe na czas konkurencji. Wycofanie i przywrócenie są dostępne między konkurencjami. Automatyczne głosowanie, ceny, wybór nagrody i ruch w wyścigu czekają na wymagane decyzje także po 00:00. Awaryjne zamknięcie głosowania lub cen pomija brakujące decyzje i zapisuje powód. Wyścig przy brakującym ruchu pozostaje w fazie decyzji. Wcześniejsze zakończenie rund Targu nadal prowadzi przez ujawnienie i wybór nagrody.

## Harmonogram orientacyjny

Przyjazd 16:30, otwarcie 17:00, Mniejszość 17:15, Targ 17:55, jedzenie 18:55 i Dyktator 19:35. Godziny są organizacyjne. Administrator wybiera kolejność, przerwy i termin rozegrania Środkowego Wyścigu.
