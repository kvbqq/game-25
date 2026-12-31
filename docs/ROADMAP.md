# GAME25 | Roadmapa

Termin 19.12.2026. Priorytet: stabilność, minimum użyteczne, następnie liczba gier, dopiero potem oprawa. Plan nie gwarantuje ukończenia wszystkich gier.

1. Przygotowanie: repo, dokumentacja, środowisko Node/Git/Codex. Zweryfikować zgodność wersji, dostęp do zapisu, podstawowe polecenia.
2. Szkielet: React/TypeScript/Vite, trzy ścieżki, minimalne UI, typy, testy, README, konfiguracja nazwy. Bez gier, bez udawania gotowej synchronizacji. Commit po weryfikacji.
3. Poczekalnia Supabase: oddzielne sesje admina, gracza i TV, samodzielna rejestracja przez QR lub kod pokoju, odzyskiwanie dostępu, zarządzanie składem, RLS, synchronizacja i testy wielu urządzeń. Fazy, timer i zdarzenia konkurencji trafiają do pionowego przekroju Mniejszości. Przegląd architektury ze znajomym.
4. Silnik i trzykolorowa Mniejszość obejmują poczekalnię z krótszymi kodami, próbę, fazy i timer, tajne decyzje, rozliczenie, ranking, ekran TV i symulator. Sprawdzono lokalnie składy 12–15 osób oraz trzy widoki. Po wdrożeniu migracji przeprowadzono [weryfikację live na game25-dev](LIVE_VERIFICATION_REPORT.md).
   Interaktywny tryb testowy rozszerza ten etap o osobne pokoje z botami, planowanie ich decyzji i archiwizację po resecie. Migracje 007–009 dodają tę funkcję bez zmian w punktacji.
   Etap 3.5 dodaje automat serwerowy, krótszą ścieżkę głosowania, rankingi TV 16:9 oraz bezpieczne zarządzanie pokojami. Migracje 010–013 obejmują rejestrację Supabase Cron. Migracja 014 dodaje pauzę awaryjną i diagnostykę. Telefon pobiera bieżącą fazę po powrocie do aplikacji i pokazuje ranking w lobby oraz w finale. Szczegóły w [raporcie odporności](RESILIENCE_REPORT.md).
5. Etap 4 wprowadza Targ V2, oczekiwanie na komplet wymaganych decyzji niezależnie od zegara i wspólne dźwięki TV. [Raport etapu 4](STAGE4_REPORT.md) opisuje testy lokalne i live oraz zadania do próby na fizycznych urządzeniach. Etap 5 dodaje Dyktatora. Wyniki balansu i weryfikacji zawiera [raport etapu 5](STAGE5_REPORT.md).
6. Etap 5.1 wprowadza nową punktację Agenta i domyślny wariant B Detektywa. [Raport etapu 5.1](STAGE5_1_REPORT.md) porównuje symulacje obu wersji. Wartości kolejnych zmian zatwierdza właściciel.
   Etap 5.2 dodaje wcześniejszą nominację, ogranicza skład głosujących nad rządem, ujednolica odrzucanie ustaw i wprowadza ręcznie kończone podsumowanie. [Raport etapu 5.2](STAGE5_2_REPORT.md) opisuje weryfikację i ponowną symulację.
   Etap 5.3 usprawnia wybór testera i skracanie faz czasowych. Rozszerza finał TV o działania specjalnych ról i poprawia dopasowanie widoków. [Raport etapu 5.3](STAGE5_3_REPORT.md) zawiera instrukcję i zrzuty.
7. Etap 6 dodaje Środkowy Wyścig, niezależne powtórki konkurencji, poprawki Dyktatora, synchronizację pokoju i odliczanie tylko przy obowiązkowych decyzjach. [Raport etapu 6](STAGE6_REPORT.md)
   Etap 6.1 łączy fazy Środkowego Wyścigu, odświeża planszę i kontroler oraz dodaje finałowe ciekawostki. [Raport etapu 6.1](STAGE6_1_REPORT.md)
   Etap 7 zamyka katalog pięciu konkurencji Buntem na Statku i dopracowuje czytelność toru oraz ujawnienie sojusznika w Środkowym Wyścigu. [Raport etapu 7](STAGE7_REPORT.md)
8. Etap 8 odświeża oprawę pięciu konkurencji, lobby, ranking, finał i kolejność sterowania na laptopie. [Raport etapu 8](STAGE8_REPORT.md)
   Etap 8.1 skraca wprowadzenia, łączy rozmowy z głosowaniem w Mniejszości, dopracowuje ujawnienie Targu i dodaje wielki finał turnieju. [Raport etapu 8.1](STAGE8_1_REPORT.md)
9. Próba generalna na docelowych urządzeniach, instrukcje i materiały awaryjne. Publikacja oraz przygotowanie właściwego środowiska to odrębne zadania.
