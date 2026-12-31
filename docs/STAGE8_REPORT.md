# GAME25 | Raport etapu 8

Etap 8 wprowadza wspólną oprawę pięciu konkurencji, poczekalni, rankingów i finału. Styl nawiązuje do zaakceptowanego ekranu zasad Środkowego Wyścigu. Widoki korzystają z ciemnego tła, kontrastowej typografii, dużych liczb oraz własnych kolorów i motywów każdej gry.

## Zakres zmian

| Konkurencja | TV | Telefon |
| --- | --- | --- |
| Mniejszość | Trzy duże pola drużyn, licznik decyzji, animowane liczebności, punkty na osobę i osobny komunikat przy braku zwycięzcy. Głosy indywidualne otwierają się w dozwolonej fazie. | Podpisane i graficznie odróżnione wybory, zaznaczenie, potwierdzenie i stan oczekiwania. |
| Targ | Sześć akcentów owocowych, minimalna cena, oznaczenie najkorzystniejszych ofert, wyróżniona ZMIANA i komunikaty o nagrodzie. SEKRETY przechodzą przez istniejące ujawnienie. | Wspólny nagłówek, bieżące rynki i formularz obu cen. |
| Dyktator | Odświeżone zasady, błękitne i czerwone tory ustaw, wyraźniejszy aktualny rząd i kolejka Liderów. Historia zostaje widoczna podczas dedukcji. Dopasowano skazania, głosowanie finałowe i podsumowanie ról oraz działań. | Spójny nagłówek fazy, rundy i czasu. Prywatne dane i kontrolki korzystają z dotychczasowych projekcji. |
| Środkowy Wyścig | Zaakceptowany ekran zasad oraz główny tor i animacja przesunięć pozostają. Podczas gry znika prawa kolumna punktacji. Po sekwencji ujawniania trwałe podsumowanie jednocześnie pokazuje klasyfikację, sojuszników pod nickami i trzy ciekawostki aż do ręcznego zakończenia. | Tajny sojusznik jest wyróżniony w prezentacji zasad. Historia ruchów jest dostępna po finale. |
| Bunt na Statku | Morskie akcenty na planszy trzech statków, oznaczenia wypraw, kapitanów, wypłynięcia, stłumienia i przejęcia skarbu. Wyniki pokazują decyzje i indywidualny łup po ujawnieniu. | Bez historii poprzednich rund w trakcie gry. Rozwijany skład własnej załogi zawiera same nicki i oznaczenie kapitana. Ikony i liczby pokazują skarb, próg wyprawy, udział, próg buntu i karty. Wynik bieżącej wyprawy pokazuje własny łup. Pełna historia wraca po grze. |

`ShowStage.tsx` i `show.css` definiują tokeny i współdzielone nagłówki, zegary, postęp, bloki zasad oraz ikony. `TournamentGame.tsx` zawiera planszę Mniejszości i ranking z podium honorującym miejsca ex aequo. `DisplayView.tsx` i `RegistrationQr.tsx` obsługują oprawę poczekalni, kod pokoju i QR. `PlayView.tsx` oraz kontrolki Mniejszości i Buntu zmieniają dołączanie i obsługę decyzji. `AdminRoom.tsx` i `EngineAdmin.tsx` umieszczają najważniejsze działania nad podglądem i wydzielają opcje awaryjne. Szczegóły widoków opisuje [specyfikacja UI](UI_DESIGN.md).

Targ i Dyktator współdzielą między oprawą i dźwiękiem czas ważności komunikatów. Głośność, wyciszenie i aktywacja dźwięku pozostają w tej samej sesji ekranu także przy wejściu do konkurencji. Efekty korzystają z istniejących identyfikatorów zdarzeń i reguły odliczania przy wymaganych decyzjach.

## Weryfikacja

- `npm.cmd run check` oraz `npm.cmd run typecheck` obejmują lint, 124 testy Vitest, kompilację i oddzielną kontrolę typów.
- `npm.cmd run test:e2e` zaliczyło 6 testów podstawowych. Z `GAME25_LOCAL_ENGINE_E2E=1` przeszła pełna regresja 18 scenariuszy w Chromium i PGlite. Weryfikacja obejmuje TV 1280 × 720 i 1920 × 1080 oraz wybrane sceny 1160 × 650. Decyzje na telefonach sprawdzono przy szerokościach 360, 390 i 430 px.
- Scenariusze zagęszczonych widoków obejmują 15 długich nicków, remis wszystkich na podium, 30 ofert Targu i 15 sprzedawców o długich nickach na jednym rynku, dziewięć rund Dyktatora, nierówny tor Wyścigu z remisem oraz trzy listy ciekawostek po 15 nazwisk. Skrajny układ trzech list sprawdzono na kontrolowanej projekcji Playwright, a pełne rozegranie Wyścigu na PGlite. Sprawdzono pełne pięć rund Buntu i podsumowanie z historią na telefonie.
- Testy regresji odtwarzają ZMIANĘ w ostatniej sekundzie negocjacji i mierzą sygnał na wyjściu Web Audio. Sprawdzono odświeżenie stanu, zasady jawności i automatyczną rozgrywkę bez otwartego panelu.
- Testy układu wykryły przepełnienie kart Targu przy ZMIANIE i w wynikach oraz historię Dyktatora i długie nicki wymagające korekt proporcji. Po korektach scenariusze zagęszczonych widoków przeszły ponowną weryfikację.

## Serwer i próba ręczna

Zmiany obejmują frontend i testy. Etap nie dodaje migracji, nie zmienia bazy, automatu, uprawnień, mechanik ani konfiguracji punktacji. Testy tego etapu wykonano lokalnie. Brak wdrożenia na hosting oraz dodatkowych symulacji balansu.

Uruchom aplikację poleceniem `npm.cmd run dev`. Dla próby w sieci lokalnej użyj `npm.cmd run dev -- --host 0.0.0.0` i adresu LAN skonfigurowanego zgodnie z [README](../README.md). Otwórz pokój testowy, dołącz z osobnego profilu, uzupełnij skład i otwórz TV z panelu. Włącz dźwięk ikoną głośnika. Porównaj czytelność z kanapy w fazie decyzji, wyniku i rankingu. W Wyścigu obejrzyj połączoną planszę po animacjach, a w Buncie sprawdź różnicę między składem załogi w trakcie gry a końcową historią. Do sprawdzenia na urządzeniach pozostają fizyczny rozmiar i czytelność z odległości, głośność TV, wygoda dotyku oraz rejestracja przez QR w docelowej sieci Wi-Fi.
