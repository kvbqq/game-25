# GAME25 · filmy instruktażowe · 18.12.2026

Wdrożenie [game25-peach.vercel.app](https://game25-peach.vercel.app) `dpl_CeXfeCAyo4BV8rRuYQjxHdKxaxui` ma status READY. Na game25-dev zastosowano migrację 040. Historia zgodna, ponowny plan pusty. Bez zmiany Cron, zasad, czasów gier i rozliczeń.

## Obsługa

W **Filmy instruktażowe** włączone jest domyślnie **Pokazuj filmy przed konkurencjami**. W standardowym trybie automatycznym wybierz grę i jej zwykły przycisk rozpoczęcia. TV odtwarza film przed zegarem zasad. Brak nagrania lub **Rozpocznij bez filmu** pozostawia zwykły start. Na TV przed pokazem ustaw **Głośność filmu**. Wyciszenie główne obejmuje lektora, wyłączenie muzyki go nie wyłącza.

Przy blokadzie autoplay kliknij **Odtwórz film z dźwiękiem** na TV. Na panelu są **Pauza filmu**, **Wznów film**, **Odtwórz od początku** oraz **Pomiń film i przejdź do zasad**. W razie utraty TV otwórz go ponownie lub pomiń film. Pozycja panelu i wznowienie po odświeżeniu są przybliżone na podstawie zdarzeń i czasu serwera. Nie ma zapisu pozycji co sekundę. TV buforuje jeden najbliższy materiał przez natywny preload. Zakres buforowania zależy od przeglądarki. Potrzebny jest internet.

## Dodawanie i podmiana

Umieść `DYKTATOR.mp4` i `WYSCIG.mp4` w `C:\Users\korne\Desktop\capcut export\GAME25` (16:9, co najmniej 1080p). Na tym komputerze w PowerShell w katalogu `C:\Projects\game25` wykonaj jedno polecenie.

```powershell
npm.cmd run videos
```

Skrypt używa zalogowanego CLI i narzędzi z `%LOCALAPPDATA%\GAME25-video-tools`. Rozpoznaje pliki po nazwie i SHA-256, koduje kopie poza repozytorium i aktualizuje katalog po sprawdzeniu dostępu do plików w Storage. Brak pliku lokalnego nie usuwa filmu z serwera. Odśwież panel i TV w lobby, aby od razu sprawdzić nowe czasy. Wdrożenie frontendu nie jest potrzebne. Pliki powyżej 50 MiB po pierwszym kodowaniu są ponownie kodowane w dwóch przebiegach. Skrypt zatrzyma się, jeżeli nie osiągnie limitu w dopuszczonym zakresie jakości. Ta ścieżka nie była potrzebna przy pierwszych trzech filmach.

## Pliki i próby

| Oryginał MP4 | Czas | FPS przed → po | MB przed → po |
|---|---:|---:|---:|
| START-MNIEJSZOSC | 1:50 | 60 → 30 | 167,51 → 38,71 |
| TARG | 2:03 | 60 → 30 | 187,26 → 37,12 |
| BUNT | 1:32 | 30 → 30 | 94,10 → 25,33 |

Oryginały i kopie mają 1920×1080, H.264, yuv420p i AAC-LC stereo 44,1 kHz. FFmpeg skopiował audio bez rekompresji, zastosował faststart i sprawdził dekodowanie. Łącznie 101 164 446 B. Projekt miał 0 B obiektów i limit 50 MiB na plik. [Plan Pro obejmuje 100 GB Storage](https://supabase.com/docs/guides/storage/pricing). Publiczny bucket `game25-instructions` umożliwia odczyt przez link. Brak polityk zapisu dla graczy. Bez kluczy serwerowych i filmów w buildzie. Powtórzenie importu nie zmieniło katalogu.

- PGlite potwierdził uprawnienia, brak startu timera podczas filmu, jednokrotny start przy ponowieniu i pominięciu, powtórkę gry oraz brakujące filmy. Lint, typecheck i build przeszły.
- Chrome z lokalnym frontendem i rzeczywistym Supabase odtworzył fragmenty Mniejszości i Targu oraz cały Bunt. Przy zamkniętym panelu po Buncie automatycznie ruszyły zasady. Dyktator i Wyścig przeszły bezpośrednio do zasad. Wykryto konflikt wersji przy jednoczesnym błędzie pobierania i pominięciu. Po dodaniu jednego ponowienia dla tej samej gry i filmu próba przeszła.
- Publiczny test w oddzielnym pokoju potwierdził blokadę autoplay, obsługę kliknięciem, odtwarzanie Mniejszości 1080p, pauzę, wznowienie, odświeżenia panelu i TV, restart, pominięcie i zegar zasad. Brak żądań wideo z telefonu i panelu. Muzyka pozostała wyłączona, ścieżka filmu aktywna. Fizycznego nagłośnienia sali nie sprawdzano.

## Powrót do poprzedniej wersji

Najprościej odznaczyć **Pokazuj filmy przed konkurencjami**. Pełny powrót frontendu wykonuj między grami po zakończeniu lub pominięciu filmu. W katalogu projektu użyj `vercel.cmd rollback dpl_CKNEEHp6vR6tnBoV4ScEBsKU7C7D` i odśwież karty. Poprzedni frontend działa z migracją 040 bez korzystania z funkcji filmów. Lokalny punkt sprzed zmian to tag `game25-before-videos-2026-12-18` (`fea08fb`).
