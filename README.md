# Spel

Ett mobilspel för Android, byggt steg för steg. Du åker skateboard genom ett kustlandskap
med backar, stor blå himmel, moln och havet nedanför. Vägen delar sig slumpmässigt mot
**Staden**, **Krönet**, **Stranden** eller fortsätter på **Kustvägen** – styr för att välja.
Landskapet och vägnätet slumpas om vid varje start.

**Rundor och poäng:** rundan börjar med en knuff. Nedförsbackar ger fart, uppförsbackar och rullmotstånd bromsar.
När farten tar slut är rundan över och sträckan blir poäng (1 poäng per 10 m), som används i
**färdighetsträdet** (`www/skills.js`, ritas av `www/ui-skills.js`): Försiktiga skjut → Bättre hjul → tre grenar
(Kraft, Luft, Teknik). Poängen används också på **världskartan** (`www/ui-map.js`), som är ett tower defence: dimvättar kliver
i land och går längs stigen mot Hemmet. Köp och uppgradera torn (Slangbella, Vattenkanon, Fyrtorn,
Fyrverkeri) och åk skateboard mellan vågorna för att tjäna fler poäng. Ett köpt torn blir en byggplats:
man måste åka dit med skateboarden för att det ska byggas.

**Skejtvärlden är ön på kartan** i skala 1 ruta = 1000 × 1000 m (`www/mapdata.js` delas av kartan och
`www/world.js`). Ängar, skog, kullar, fjäll och strand ligger där de ligger på kartan, och vättarnas stig
finns som *Stora vägen*. Vägarna delar sig åt alla håll – följ kompassen och välj rätt väg för att nå tornet.
Var man hamnar efter en runda sparas som ens position. Hinner man inte fram kommer en våg.

**Permanenta vägar** (`www/roads.js`): varje väg som byggs sparas, finns kvar i kommande rundor och ritas
på kartan. Vid delningar nära Stora vägen leder en gren dit.

**Strid:** vid Stora vägen kan man trycka *Stanna och slåss*. En vätte på kartan blir 15 vättar i skejtvyn.
Dra för att sikta, tryck *Skjut*, kliv åt sidan med ◀ ▶. Man har 100 hp. Vapnen finns i färdighetsträdets
Vapen-gren (Kottar → Bättre kast → Slangbella → Fyrverkeripistol). Tornen skjuter som vanligt.

**Garage** (`www/garage.js`): skateboard (ger poäng för sträckan), krossmotorcykel (kör överallt på land,
bensin) och amfibiebåt (vägar på land, fritt i havet, bensin). Köp bensin, större tank och bensinsnålhet.

**Kartan:** fyra torn per ruta (tryck på rätt del av rutan). Vättarna kommer från havet längs sjövägen;
sjötorn (Sjömina, Bojkanon) byggs i vattnet. Fler städer (Hamnstad, Ängby, Skogsby, Öby) och miljöer
(björkskog, blomsteräng, våtmark). I utvecklarläget finns ⏮ ⏭ för att byta våg.

**Styrning:** ◀ ▶ eller svep åt sidan för att svänga, tryck på skärmen eller *Hoppa* för att hoppa, *Skjut* (eller ↓) för att sparka fart.
På dator: piltangenter/A D och mellanslag.

Spelet finns både som webbapp (som går att installera) och som Android-app (APK),
och båda har en knapp som uppdaterar appen till senaste versionen.

## Så hänger det ihop

```
GitHub-repo (standardbranchen)
   │
   ├── Netlify ──────────► webbappen (PWA) på din Netlify-adress
   │                        • öppna i mobilens webbläsare → "Installera som app"
   │                        • Meny → "Sök efter uppdatering" hämtar ny version
   │
   └── GitHub Actions ───► ny APK under Releases vid varje push
                            • Android-appen: Meny → "Sök efter uppdatering"
                              laddar ned nya APK:n, du trycker Installera
```

Båda varianterna kollar också själva efter uppdatering när appen startas, och visar
en ruta högst upp när en ny version finns.

## Mappar och filer

| Sökväg | Vad |
| --- | --- |
| `www/` | Själva appen (det som visas). Allt spelinnehåll hamnar här. |
| `www/world.js` | Det slumpade landskapet och vägnätet med delningar. |
| `www/game.js` | **Spelet** (3D med three.js): terräng, hav, hus, fysik och kamera. Överst finns `CFG` med fart, hopphöjd, svängning m.m. |
| `www/sky.js` | Den målade himlen med stackmoln och berg vid horisonten. |
| `www/rider.js` | Skejtaren (kläder, ryggsäck, bräda). |
| `www/textures.js` | Texturer som målas i koden: gräs, betong, husfönster, grästuvor. |
| `www/outline.js` | Tuschkonturer runt figurer och hus. |
| `www/post.js` | Handritad efterbehandling: tuschlinjer, darr, papper och färgton. |
| `www/vendor/three.min.js` | 3D-biblioteket three.js. Byggs om med `npm run vendor`. |
| `www/app.js` | App-skalet: meny, versionsinfo och uppdateringslogik. |
| `www/sw.js` | Service worker: offline-stöd och uppdateringar för webbappen. Lägg till nya filer i listan `ASSETS`. |
| `scripts/stamp-version.mjs` | Ger varje bygge ett unikt byggnummer (commit-tiden). |
| `netlify.toml` | Inställningar för Netlify. |
| `.github/workflows/android.yml` | Bygger och publicerar APK:n. |
| `capacitor.config.json` | Inställningar för Android-appen (namn, app-id). |

Versionsnumret (t.ex. `0.1.0`) ändras i `package.json`. Byggnumret sätts automatiskt.

## Koppla Netlify

1. På Netlify: **Add new site → Import an existing project → GitHub** och välj `markisolering/spel`.
2. Allt annat läses från `netlify.toml` (bygg-kommando och publiceringsmapp `www`). Tryck **Deploy**.
3. Öppna adressen på telefonen i Chrome → Meny i appen → **Installera som app**.

## Android-appen

* Varje push till standardbranchen bygger en ny APK och lägger den under **Releases** i GitHub.
* Senaste APK:n finns alltid på
  `https://github.com/markisolering/spel/releases/latest/download/spel.apk`
  (webbappen visar en länk till den när den öppnas på en Android-telefon).
* Första gången: ladda ned filen och tillåt installation från webbläsaren när Android frågar.

### Signering (viktigt)

Android uppdaterar bara en installerad app om den nya APK:n är signerad med **samma nyckel**.

* Utan inställningar signeras APK:n med testnyckeln `signing/test.keystore`, som ligger i
  repot. Det duger för test, men eftersom repot är publikt kan vem som helst använda den nyckeln.
* Innan spelet delas med andra: skapa en egen nyckel och lägg in den som secrets i GitHub
  (**Settings → Secrets and variables → Actions**):
  * `ANDROID_KEYSTORE_BASE64`: nyckelfilen base64-kodad
  * `ANDROID_KEYSTORE_PASSWORD`: lösenordet
  * `ANDROID_KEY_ALIAS`: aliaset

  Efter bytet måste appen avinstalleras och installeras om en gång. Spara nyckeln säkert:
  tappar du den måste alla installera om appen igen.

## Köra lokalt

```bash
npm install
npm run serve        # webbappen på http://localhost:8080
```

## Balans (mätt med automatiska testkörningar)

Tanken är att olika *builds* ska fungera och att man växlar mellan att tjäna poäng och försvara ön.

| Inkomst | Ungefär |
| --- | --- |
| Skejtrunda, ny spelare | ~40 p (45 s) |
| Skejtrunda, Kraft-grenen | ~200 p (3 min) |
| Skejtrunda, Teknik-grenen (Poängjägare) | ~140 p (1,5 min) |
| Strid med rätt vapen för vågen | ~45–50 p/min + skyddar Hemmet |
| Klarad våg | 5 + 3 × vågnummer, +1 p per vätte |

| Försvar (torn på bra platser) | Klarar ungefär |
| --- | --- |
| 100 p | våg 4 |
| 400 p | våg 8 |
| 1000 p | våg 12–13 (alla tornsorter ungefär lika bra) |
| 3000 p | våg 16–21 (blandade torn bäst: vatten blöter, fyrtorn lyser upp) |

Siffrorna finns i `www/ui-map.js` (torn, vättar, vågor), `www/skills.js` (färdigheter, vapen),
`www/garage.js` (fordon, bensin) och `CFG`/`V3` i `www/game.js` (fysik, strid).
