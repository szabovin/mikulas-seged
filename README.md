# 🎅 Mikulás Segéd

Telefonos web-app (PWA) céges Mikulás-rendezvényre. A segítő a telefonon nyomja a gombokat, a hang a Mikulás bluetooth fülesébe megy: a gyerek **neve + életkora**, majd egy **érdekesség** róla. Így a Mikulás lista nélkül, személyesen tud szólni minden gyerekhez.

- Teljesen offline működik (az első megnyitás után repülő üzemmódban is).
- A gyerekek adatai **csak a telefonon** vannak (localStorage). Nincs szerver, nincs analitika, nincs külső hívás.
- Magyar felolvasás a telefon saját hangjával (Web Speech API).

**Élő oldal:** https://szabovin.github.io/mikulas-seged/

## Használat a rendezvényen

| Gomb | Mit csinál |
|---|---|
| 🔊 **Név** | Bemondja a nevet (vagy a kiejtési alakot), és kipipálja a gyereket. Újrajátszáskor a Kor és az Infó gomb is újra aktív lesz |
| 🔊 **Kor** | Ha a kor szám: „6 éves”. Ha szöveg (pl. „másfél éves”, „ovis”): szó szerint azt mondja. Ha nincs megadva, szürke |
| 🔊 **Infó** | Szó szerint felolvassa az érdekességet. Ha nincs megadva, szürke |
| ✓ pipa | Kézzel ki-be kapcsolható. Kivételekor a gyerek minden gombja újra aktív lesz |
| 🔇 **Csend** (lebegő gomb jobb alul) vagy **hosszú nyomás** egy hang gombon | Azonnal elhallgat, és a várakozó sort is kiüríti |

- **Sorban állás:** ha több gombot nyomsz meg, a hangok sorban, egymás után szólnak (pl. Név → Kor → Infó gyorsan egymás után). A várakozó gombokon szaggatott keret és sorszám látszik, a 🔇 Csend gombon pedig piros jelvény mutatja, hány vár. Egy már várakozó gomb újbóli megnyomása nem kerül be még egyszer; 600 ms-on belüli dupla koppintást figyelmen kívül hagy.
- 🔍 **Keresés**: a lebegő nagyító (a Csend fölött) nyitja meg a keresőt; újra megnyomva vagy ✕-szel bezárul és törlődik.
- A lejátszott gombok elhalványulnak (de nyomhatók maradnak). A kipipált gyerek sora csak akkor halványul el, ha már a következő gyerek nevét játszottad be.
- „Még nincs” szűrő: csak a még ki nem hívott gyerekek. A most kipipált gyerek sora nem tűnik el azonnal (hogy az érdekességet is be lehessen játszani), csak a következő szűrésnél/keresésnél.
- ✏️ **Szerkesztő mód**: hozzáadás, szerkesztés, törlés, áthúzás (☰ fogantyú), ▲▼ nyilak, rendezés névre / korra / kihívásra. Rendezvény közben kapcsold ki, így semmit nem lehet véletlenül törölni vagy elhúzni.
- 👨‍👩‍👧‍👦 **Testvérek összevonása** (szerkesztő módban): listázza az azonos szóval (vezetéknévvel) kezdődő neveket. Jelöld be a testvéreket, majd **Összevonás** → előnézet → megerősítés. Családonként egy sor lesz belőlük: „Löschnig Dénes, Donát és Dalma”, kor: „12, 10 és 7 éves” (idősebbek elöl), az infók névvel egymás után („Dénes: … Dalma: …”). A külön sorok törlődnek, **nem vonható vissza** (előtte érdemes JSON-mentést csinálni).
- ☰ **Menü**: CSV import, export **.xlsx**-be (Excel és Google Táblázatok is helyesen nyitja, ékezetekkel) és CSV-be (Excelhez), JSON biztonsági mentés és visszatöltés, minta CSV, beállítások, „Mind visszaállítása” (pipák törlése), „Összes adat törlése” (kétlépcsős megerősítéssel, a rendezvény utáni adattisztításhoz).

## CSV formátum

```
name;age;funfact;ttsname
Anna;6;Idén született kistestvére, Bence;
Máté;8;Jövőre megy iskolába;
```

- Csak a név kötelező; a kor és az érdekesség elhagyható. A kor lehet szám (`6` → „6 éves”) vagy szöveg (`másfél éves` → szó szerint).
- Oszlopnevek (kis/nagybetű, ékezet mindegy): `name`/`név`, `age`/`kor`/`életkor`, `funfact`/`fun fact`/`érdekesség`/`infó`, `ttsname`/`kiejtés` (nem kötelező), `called`/`kihívva` (nem kötelező).
- Elválasztó: pontosvessző, vessző vagy tabulátor, ezt magától felismeri. UTF-8 (BOM-mal vagy anélkül), a magyar Excel windows-1250 mentése és az UTF-16 „Unicode szöveg” is működik. Idézőjeles mezőkben lehet vessző, pontosvessző és sortörés is.
- **Kiejtés** oszlop: ha a felolvasó rosszul mondja a nevet, ide írd fonetikusan (pl. `Dzsesszika`). A kijelzőn a rendes név marad.
- Ha a fájlt korábban rossz kódolással nyitotta meg és mentette vissza valami (pl. a Google Táblázatok mobilapp: „KovÃ¡cs”), az import ezt automatikusan visszajavítja.
- Import előtt előnézet: a hibás sorok (hiányzó név, nem szám kor) pirosak és kimaradnak. Utána: **Hozzáfűzés** vagy **Lista cseréje**.
- Betöltés módjai: fájlválasztó (pl. emailből letöltött csatolmány), szöveg beillesztése (Excelből vagy Google Táblázatból kimásolva), Androidon pedig **Megosztás → Mikulás Segéd** közvetlenül az email csatolmányából (ha az app telepítve van).

Minta: [`pelda.csv`](pelda.csv).

## Hostolás

HTTPS kell (a PWA csak úgy működik). Build nincs, a fájlokat csak ki kell tenni.

**GitHub Pages:** a repó *Settings → Pages* oldalán: *Source: Deploy from a branch*, *Branch: `main`*, mappa `/ (root)` → *Save*. Pár perc múlva elérhető: `https://<felhasználó>.github.io/mikulas-seged/`.
(Ingyenes fiókkal a Pages csak nyilvános repóból megy. A kódban nincs személyes adat.)

**Netlify:** app.netlify.com → *Add new site → Deploy manually*, és húzd rá a mappát. Vagy kösd a GitHub-repóhoz, build parancs nélkül.

A menü alján látszik a verzió és a kiadás ideje (a szerver szerinti utolsó módosítás). Frissítés után a `sw.js` elején a `VERSION` értékét növeld meg (pl. `v2`), különben a telefon a régi, gyorsítótárazott változatot mutatja.

## Telepítés a telefonra

**Android (Chrome):** nyisd meg az oldalt → ⋮ menü → **Alkalmazás telepítése** / **Hozzáadás a kezdőképernyőhöz**.
**iPhone (Safari):** Megosztás gomb → **Főképernyőhöz adás**.

Utána egyszer nyisd meg internettel, és onnantól offline is megy. **A rendezvény előtt** próbáld ki repülő üzemmódban, a fülessel együtt.

## Magyar felolvasó hang

**Android:** Beállítások → (Rendszer →) Nyelvek és bevitel → **Szövegfelolvasás** → előnyben részesített motor: *Google beszédszolgáltatás* → ⚙️ → **Hangadatok telepítése** → *Magyar* → letöltés. A hangot **töltsd le**, különben internet nélkül nem szól.
**iPhone:** Beállítások → Kisegítő lehetőségek → Felolvasott tartalom → Hangok → **Magyar** → tölts le egy hangot (pl. Mariska, a „Továbbfejlesztett” jobb).

Az appban: ☰ → **Beállítások** → hang, sebesség, hangmagasság, hangerő, **Teszt**. A fülessel együtt érdemes beállítani. Ha nincs magyar hang, az app figyelmeztet.

## Tippek

- A képernyőt az app ébren tartja (Screen Wake Lock). Ha a böngésző ezt nem tudja, az app jelzi. Ilyenkor állítsd a képernyőzárat 30 percre.
- Kapcsold ki a „Ne zavarjanak” módot, vagy engedd, hogy a médiahang szóljon. Az értesítési hangokat viszont némítsd, hogy ne menjenek a Mikulás fülébe.
- A rendezvény után: ☰ → **Összes adat törlése**.

## Fájlok

`index.html`, `app.js`, `style.css`: az app (vanilla JS, nincs framework) · `sw.js`: offline gyorsítótár és megosztási cél · `manifest.webmanifest` · `icons/` · `pelda.csv`
