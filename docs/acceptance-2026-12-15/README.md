# GAME25 · końcowy odbiór produkcyjny · 15.12.2026

**Zaliczony. Etap programowania zakończony.** Jeden pełny turniej testowy na [publicznym wdrożeniu](https://game25-peach.vercel.app), bez ponownego uruchomienia. Okno pomiaru 00:46:45–00:57:21 UTC (01:46:45–01:57:21 w Polsce). Od utworzenia pokoju do sprawdzenia finału minęło 629 s.

## Wersja przyjęta

- Vercel `dpl_CKNEEHp6vR6tnBoV4ScEBsKU7C7D`, pakiet 0.1.0, plik `/assets/index-DU-oBm9T.js`, SHA-256 `42FB8DB1A10C9888CFA0252015A617068ACEE772844CC9927DDA3B5F452AE67D`. Identyfikator i suma dotyczą publicznej wersji. Lokalny HEAD nie obejmuje wszystkich zmian.
- Supabase game25-dev, Pro Small 2 GB według właściciela. Po restarcie PostgreSQL zgłosił 512 MB shared_buffers i limit 90 połączeń (wcześniej 60). Migracja `20261203003900_history_on_demand.sql` wdrożona, historia zgodna, plan pusty. Frontend bez ponownego wdrożenia. Bez zmian mechanik, punktacji, wyglądu i audio.

## Przebieg i wyniki

Playwright uruchomił 14 pełnych kontrolerów Chromium, panel i TV z 16 istniejącymi sesjami. Każdy kontroler odebrał stan wszystkich pięciu gier. Decyzje wysyłał skrypt przez RPC w sesjach uczestników. Pierwsze głosowanie Mniejszości wysłano równocześnie, później uczestnicy czekali losowo 1,2–5,1 s z możliwością nakładania się żądań. Zachowano skrócone timery testowe. Użyto trybu zwykłego z GAME25_AUDIT_LIVE, GAME25_HOSTED_E2E i GAME25_PACED ustawionymi na 1 oraz opcji --retries=0.

| Gra | Rundy | Czas | Indywidualne rozliczenie i ranking po powrocie do lobby |
|---|---:|---:|---|
| Mniejszość | 5 | 58 s | zgodne |
| Targ | 5 | 125 s | zgodne |
| Dyktator | 7 | 211 s | zgodne |
| Środkowy Wyścig | 6 | 81 s | zgodne |
| Bunt na Statku | 5 | 128 s | zgodne |

Niezależne przeliczenie potwierdziło punkty wszystkich graczy po każdej grze. W księdze jest 70 wpisów, po 14 różnych uczestników na każdą grę. Serwer zakończył pięć gier i turniej. TV pokazał wielki finał, ujawnienie zwycięzcy, podium i tabelę 14 osób. Zwycięzca na ekranie odpowiadał największej sumie punktów. Miejsca i sumy w końcowej projekcji zgadzały się z przeliczeniem. Podium po zaokrągleniu do 0,1 pkt — Audyt 02 (33,5), Audyt 06 (33,1), Audyt 01 (28,8).

## Wydajność i stabilność

| Pomiar | Poprzedni odbiór na Nano, 038 | Small, 039 |
|---|---:|---:|
| Ukończone gry | 3/5 | 5/5 |
| Timeouty SQL | 4 | 0 |
| Wpisy o długim oczekiwaniu na blokadę | 2 | 0 |
| Cron, udane / wszystkie | 172/173 | 315/315 |
| Najdłuższe wykonanie Cron | 12,78 s | 0,105 s |
| Średni czas SQL odczytu stanu zamkniętego pokoju Dyktatora | 12,96 ms | 2,88 ms |
| Rozmiar odpowiedzi JSON tego pokoju | 15 946 B | 1 770 B |

Na Small przed migracją średnia wyniosła 10,41 ms (7 wywołań w licznikach), po niej 2,88 ms (6). Krótkie pomiary poza obciążeniem. Pole lastCompleted ma teraz wartość null. Lista gier pozostała dostępna i osobne RPC historii zwróciło 14 wyników Dyktatora. Trzy lokalne testy kontraktu Mniejszości, Targu i starszego Dyktatora, typecheck oraz lint zmienionych plików przeszły.

W odbiorze odnotowano 10 950 żądań przeglądarek do Supabase, 1174 operacje SDK według licznika testu, 9071 ramek Realtime i do 16 połączeń jednocześnie. Brak zarejestrowanych błędów transportu, odpowiedzi RPC z błędem i HTTP 429. Nie było potrzeby odzyskiwania rozgrywki. W logach PostgreSQL nie odnotowano timeoutów ani długich oczekiwań. Nie wyklucza to krótkich blokad.

Zmieniły się zasoby, projekcja i tempo decyzji. Nie można przypisać całej poprawy samej instancji. Historyczne wykresy właściciela wskazywały na Nano 1,18 GB memory commitment, swap i skoki I/O wait. Brak porównawczych wykresów Small. Próba nie odtwarza kilku godzin gry na fizycznych urządzeniach.

## Zabezpieczone dane

[Wyniki i dziennik testu](audyt.json) zawierają tablice w kolejności Audyt 01–14, w jednostkach 1/360360 punktu. [Cron i księga](cron.json), [liczniki logów](logs.json) i [sumy kontrolne](SHA256.txt) są zapisane obok raportu, poza katalogiem roboczym Playwright.
