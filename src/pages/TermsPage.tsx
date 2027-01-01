import React from 'react';
import { ArrowLeft, FileText } from 'lucide-react';
import { useApp } from '../context/AppContext';

const sections = [
['1. PRODÁVAJÍCÍ A KONTAKT', `Prodávající: Ladislav Pekárek / Luvia Decor
IČO: 29905061
Sídlo: U Rejdiště 3732/15, 767 01 Kroměříž, Česká republika
E-mail: podpora@luvia-decor.cz
Telefon: +420 702 345 999
Web: www.luvia-decor.cz

Prodávající není plátcem DPH, není-li u konkrétní nabídky nebo dokladu uvedeno jinak. Doklady o nákupu jsou vystavovány podle příslušných účetních a daňových předpisů.`],
['2. ÚVODNÍ USTANOVENÍ A ROZSAH', `2.1. Tyto obchodní podmínky upravují prodej zboží, dárkových karet, digitálního obsahu, konzultací, dalších služeb a zakázkové tvorby nabízených prostřednictvím Luvia Decor.

2.2. Spotřebitelem je fyzická osoba, která mimo rámec své podnikatelské činnosti nebo samostatného výkonu povolání uzavírá smlouvu s prodávajícím nebo s ním jinak jedná.

2.3. Ustanovení těchto podmínek se použijí v rozsahu, v jakém nejsou v rozporu s kogentními právními předpisy. Zákonná práva spotřebitele nejsou těmito podmínkami omezena.

2.4. Individuální ujednání potvrzené prodávajícím a zákazníkem má přednost před těmito podmínkami v rozsahu, v jakém se od nich výslovně odchyluje.`],
['3. INFORMACE O ZBOŽÍ, CENÁCH A DOSTUPNOSTI', `3.1. Hlavní vlastnosti zboží, jeho cena a případná omezení jsou uvedeny u konkrétní nabídky. Fotografie mají informativní charakter; drobné odchylky odstínu nebo vzhledu způsobené nastavením displeje či povahou materiálu nejsou samy o sobě vadou, pokud zboží jinak odpovídá smlouvě.

3.2. Ceny jsou uváděny v měně zobrazené u nabídky. Před odesláním objednávky se zákazníkovi zobrazí cena zboží, zvolená doprava a celková částka. Náklady, které nejsou v ceně zahrnuty, jsou zobrazeny samostatně.

3.3. Je-li u zboží uvedena dostupnost, jedná se o informaci platnou v okamžiku zobrazení a může se změnit. Pokud prodávající po přijetí objednávky zjistí, že zboží nelze dodat, neprodleně zákazníka kontaktuje a nabídne zákonný postup, zejména vrácení již přijaté platby.

3.4. Případná zjevná chyba v ceně nebo popisu se řeší bez zbytečného odkladu. Prodávající zákazníka kontaktuje a navrhne další postup; již uzavřenou smlouvu nelze jednostranně měnit mimo případy dovolené právními předpisy.`],
['4. OBJEDNÁVKA A UZAVŘENÍ SMLOUVY', `4.1. Objednávku lze vytvořit prostřednictvím e-shopu. Zákazník vybere zboží, vloží je do košíku, zvolí dostupný způsob dodání, vyplní požadované kontaktní a doručovací údaje, zkontroluje rekapitulaci a odešle návrh objednávky tlačítkem „Odeslat nezávaznou objednávku“.

4.2. Před odesláním objednávky může zákazník zkontrolovat a upravit vložené údaje, položky košíku, způsob dopravy a další volby. Případné chyby může opravit návratem do příslušné části objednávkového procesu.

4.3. Odeslaná objednávka je návrhem zákazníka na uzavření smlouvy. Smlouva je uzavřena až výslovným přijetím návrhu objednávky prodávajícím, které je zákazníkovi zasláno e-mailem. Automatická zpráva o doručení objednávkového formuláře nebo potvrzení o přijetí návrhu není přijetím návrhu ani uzavřením smlouvy. Samostatná technická zpráva pouze o doručení formuláře do systému, pokud je použita, sama o sobě přijetím návrhu není.

4.4. Prodávající může před uzavřením smlouvy objednávku odmítnout zejména z objektivního důvodu, například při vyprodání, nemožnosti dodání, zjevné technické chybě nebo zjevně nesprávné ceně. Pokud již přijal platbu a smlouvu neuzavře nebo objednávku nemůže splnit, vrátí přijaté peněžní prostředky bez zbytečného odkladu.

4.5. Smlouva se uzavírá v českém jazyce. Objednávkový proces probíhá v českém jazyce. Prodávající uchovává údaje o objednávce v rozsahu potřebném pro její vyřízení a splnění zákonných povinností; zákazník obdrží potvrzení objednávky a podstatné smluvní informace v elektronické podobě.

4.6. Při odeslání objednávky zákazník potvrzuje, že se seznámil s cenou, způsobem dodání a těmito obchodními podmínkami. Samotné potvrzení seznámení s dokumentem GDPR není souhlasem se zpracováním osobních údajů; údaje potřebné pro objednávku jsou zpracovávány na příslušném právním základě.`],
['5. PLATBA A DODÁNÍ', `5.1. Dostupné způsoby platby a dodání jsou zobrazeny v košíku před odesláním objednávky. Není-li u konkrétní nabídky uvedeno jinak, je dostupnou platební metodou bankovní převod. Platební údaje a výzva k úhradě jsou zaslány až po výslovném potvrzení objednávky prodávajícím, kterým vzniká smlouva.

5.1a. Je-li v košíku nabídnuta možnost „Dobírka po zaplacení přepravy“, zákazník po potvrzení objednávky nejprve uhradí bankovním převodem cenu dopravy a případný poplatek za dobírku. Cena zboží po odečtení uplatněných slev bude uhrazena dopravci při převzetí zásilky. Výše dopravy a poplatku za dobírku je uvedena v košíku a může se lišit podle země a zvoleného přepravce. Zásilka bude předána dopravci až po připsání částky za dopravu a poplatek na účet prodávajícího. Pokud dopravce danou službu pro zásilku neposkytuje, tato možnost platby nebude nabídnuta.\n\n5.2. Způsoby dopravy a jejich ceny se mohou lišit podle země doručení, rozměrů, hmotnosti a povahy zboží. Rozhodující je nabídka zobrazená zákazníkovi v objednávkovém procesu.

5.3. Prodávající dodá zboží v dohodnutém termínu. Není-li termín sjednán, postupuje podle zákonných pravidel. Případný individuální termín nebo dostupnost osobního odběru prodávající potvrdí zákazníkovi.

5.4. Nebezpečí škody na zboží přechází na spotřebitele jeho převzetím; předání dopravci samo o sobě nepřenáší na spotřebitele riziko ztráty nebo poškození při přepravě, pokud dopravce zvolil prodávající.

5.5. Při poškození zásilky se doporučuje stav obalu a zboží zdokumentovat a bez zbytečného odkladu kontaktovat prodávajícího. Tím nejsou dotčena zákonná práva spotřebitele vůči prodávajícímu.`],
['6. ODSTOUPENÍ OD SMLOUVY – ZBOŽÍ', `6.1. Spotřebitel může u smlouvy uzavřené na dálku odstoupit bez udání důvodu ve lhůtě 14 dnů. U kupní smlouvy začíná lhůta běžet ode dne převzetí zboží spotřebitelem nebo jím určenou osobou odlišnou od dopravce. Při dodání více kusů nebo částí samostatně se počátek lhůty určí podle zákona.

6.2. Spotřebitel může odstoupit také před převzetím zboží. Odstoupení musí být prodávajícímu oznámeno jednoznačným prohlášením; lze je zaslat například e-mailem na podpora@luvia-decor.cz nebo poštou na adresu prodávajícího. Pro usnadnění lze použít vzorový formulář uvedený níže, jeho použití však není povinné.

6.3. Zboží musí spotřebitel odeslat nebo předat prodávajícímu nejpozději do 14 dnů od odstoupení, ledaže prodávající nabídne jeho vyzvednutí. Lhůta je zachována, pokud spotřebitel zboží odešle před jejím uplynutím.

6.4. Přímé náklady na vrácení zboží nese spotřebitel, pokud prodávající výslovně nepřevezme jejich úhradu nebo pokud zákon nestanoví jinak. U zboží, které vzhledem ke své povaze nelze vrátit obvyklou poštovní cestou, bude spotřebitel před uzavřením smlouvy informován o konkrétních nákladech nebo jejich rozumném odhadu. Tím není dotčena zákonná výjimka pro zboží dodané spotřebiteli domů při uzavření smlouvy mimo obchodní prostory, které nelze obvykle vrátit poštou; v takovém případě se uplatní zákonná pravidla pro jeho vyzvednutí prodávajícím.

6.5. Prodávající vrátí spotřebiteli všechny přijaté peněžní prostředky včetně nákladů na dodání, a to nejpozději do 14 dnů od odstoupení. Pokud spotřebitel zvolil dražší než nejlevnější nabízený způsob dodání, vrací se náklady na dodání pouze ve výši nejlevnější nabízené varianty. Prodávající může s vrácením peněz počkat, dokud neobdrží vrácené zboží nebo doklad o jeho odeslání, podle toho, co nastane dříve.

6.6. Peníze se vracejí stejným způsobem, jakým byly přijaty, pokud se strany nedohodnou na jiném způsobu, který spotřebiteli nezpůsobí další náklady.

6.7. Spotřebitel odpovídá pouze za snížení hodnoty zboží, které vzniklo nakládáním nad rámec nutný k seznámení se s povahou, vlastnostmi a funkčností zboží. Prodávající může takové snížení hodnoty požadovat pouze v rozsahu a za podmínek stanovených zákonem.

6.8. Od 1. ledna 2027 může spotřebitel, který uzavřel smlouvu distančně prostřednictvím online rozhraní a má zákonné právo na odstoupení, využít také online tlačítko „Odstoupit od smlouvy“. Tlačítko je dostupné v patičce e-shopu, prostřednictvím odkazu v e-mailu k objednávce a v detailu objednávky v zákaznickém účtu. Po jeho použití spotřebitel vyplní nebo potvrdí své jméno, identifikaci smlouvy a elektronický kontakt pro potvrzení a odešle prohlášení druhým tlačítkem „Potvrdit odstoupení od smlouvy“. Prodávající bez zbytečného odkladu potvrdí přijetí prohlášení v textové podobě, včetně jeho obsahu a data a času odeslání. Tím není dotčeno právo odstoupit i jiným jednoznačným způsobem ani zákonné výjimky, u nichž právo na odstoupení nevzniká.`],
['7. VÝJIMKY Z PRÁVA NA ODSTOUPENÍ', `7.1. Právo na odstoupení nelze uplatnit v případech stanovených zákonem. Může jít zejména o zboží vyrobené podle požadavků spotřebitele nebo přizpůsobené jeho osobním potřebám, zboží podléhající rychlé zkáze, zboží v uzavřeném obalu, které spotřebitel z obalu vyňal a z hygienických důvodů je nelze vrátit, nebo další případy uvedené v § 1837 občanského zákoníku.

7.2. Samotné označení zboží jako „na objednávku“ nebo „zakázkové“ automaticky nevylučuje právo na odstoupení. Výjimka se použije pouze tehdy, pokud jsou splněny zákonné podmínky, zejména jde-li skutečně o individualizované zboží podle přání spotřebitele.

7.3. Informace o případné výjimce bude zákazníkovi sdělena před uzavřením smlouvy u konkrétní nabídky.`],
['8. SLUŽBY, KONZULTACE A DIGITÁLNÍ OBSAH', `8.1. U smlouvy o službě uzavřené na dálku má spotřebitel zpravidla právo odstoupit do 14 dnů od uzavření smlouvy.

8.2. Má-li být služba zahájena před uplynutím lhůty pro odstoupení, začne prodávající s plněním pouze na výslovnou žádost spotřebitele. Spotřebitel bude předem poučen, že při odstoupení po zahájení služby uhradí poměrnou část ceny za plnění poskytnuté do okamžiku odstoupení.

8.3. Právo na odstoupení u služby zaniká po jejím úplném poskytnutí pouze tehdy, pokud bylo plnění zahájeno s předchozím výslovným souhlasem spotřebitele a spotřebitel předem vzal na vědomí, že úplným poskytnutím služby právo na odstoupení zanikne.

8.4. U digitálního obsahu nedodávaného na hmotném nosiči může právo na odstoupení zaniknout po zahájení plnění pouze při splnění zákonných podmínek, zejména po předchozím výslovném souhlasu spotřebitele se zahájením plnění, jeho potvrzení, že bere na vědomí ztrátu práva na odstoupení, a poskytnutí potvrzení prodávajícím na trvalém nosiči.

8.5. Pokud zákonné podmínky pro zánik práva splněny nejsou, zůstává spotřebiteli právo na odstoupení zachováno. Konkrétní cena, rozsah, termín a podmínky služby nebo digitálního obsahu budou uvedeny v nabídce či individuálním potvrzení.`],
['9. PRÁVA Z VADNÉHO PLNĚNÍ A REKLAMACE', `9.1. Prodávající odpovídá spotřebiteli za to, že zboží při převzetí nemá vady a odpovídá smluveným i zákonným požadavkům. Spotřebitel může vytknout vadu, která se projeví u zboží v době dvou let od převzetí, nestanoví-li zákon pro konkrétní případ jinak. U použité věci lze dobu pro vytknutí vady zákonným způsobem zkrátit na jeden rok, pokud je to výslovně sjednáno.

9.2. Projeví-li se vada během jednoho roku od převzetí, má se za to, že zboží bylo vadné již při převzetí, pokud povaha zboží nebo vady takový závěr nevylučuje.

9.3. Má-li zboží vadu, může spotřebitel požadovat její odstranění opravou nebo dodáním nové věci bez vady; zvolený způsob může prodávající odmítnout, je-li nemožný nebo nepřiměřeně nákladný. V zákonem stanovených případech může spotřebitel požadovat přiměřenou slevu nebo od smlouvy odstoupit, zejména pokud prodávající vadu odmítne odstranit, neodstraní ji řádně či včas, vada se projeví opakovaně, jde o podstatné porušení smlouvy nebo je z okolností zřejmé, že nebude odstraněna v přiměřené době.

9.4. Spotřebitel nemůže odstoupit od smlouvy pro nevýznamnou vadu; má se za to, že vada není nevýznamná. Práva z vadného plnění se nevztahují na běžné opotřebení odpovídající obvyklému používání ani na vady, o kterých byl spotřebitel předem výslovně informován a které přijal.

9.5. Reklamaci lze uplatnit e-mailem na podpora@luvia-decor.cz, telefonicky na +420 702 345 999 nebo písemně na adrese prodávajícího. Pro rychlejší vyřízení doporučujeme uvést číslo objednávky, popis vady a přiložit fotografie, je-li to vhodné. Neuvedení těchto doporučených podkladů samo o sobě nesmí vést k odmítnutí zákonného práva.

9.6. Prodávající vydá spotřebiteli potvrzení o přijetí reklamace s uvedením data, obsahu reklamace, požadovaného způsobu vyřízení a kontaktních údajů spotřebitele. Po vyřízení reklamace vydá potvrzení o způsobu a datu vyřízení, případně o provedení opravy a její době trvání.

9.7. Reklamace zboží spotřebitele bude vyřízena a spotřebitel o jejím vyřízení informován nejpozději do 30 dnů od uplatnění, pokud se strany nedohodnou na delší lhůtě. Po marném uplynutí této lhůty může spotřebitel uplatnit zákonné nároky, zejména přiměřenou slevu nebo odstoupení od smlouvy. Reklamace digitálního obsahu nebo digitální služby se vyřizuje v přiměřené době s přihlédnutím k povaze digitálního plnění a účelu, pro který je spotřebitel požadoval.

9.8. Záruka za jakost je dobrovolný závazek nad rámec zákonných práv. Je-li pro konkrétní zboží poskytnuta, její délka a podmínky budou uvedeny v záručním prohlášení nebo u nabídky. Zákonná práva z vadného plnění nejsou případnou zárukou omezena.`],
['10. SLEVOVÉ KÓDY', `10.1. Slevový kód lze použít pouze za podmínek uvedených při jeho vydání, zejména v době platnosti, minimální hodnotě objednávky, sortimentním omezení a případném omezení počtu použití.

10.2. Slevové kódy lze kombinovat pouze tehdy, pokud to podmínky konkrétní nabídky výslovně umožňují. Není-li uvedeno jinak, na jednu objednávku lze uplatnit jeden slevový kód.

10.3. Neplatný, prošlý, již použitý nebo zneužitý kód nemusí být akceptován. Pokud technická chyba brání použití platného kódu, zákazník může kontaktovat podporu; prodávající platnost a podmínky ověří.`],
['11. DÁRKOVÉ KARTY A POUKAZY', `11.1. Dárková karta představuje poukaz na čerpání hodnoty u prodávajícího podle podmínek uvedených při jejím zakoupení nebo vydání. Její hodnota, způsob uplatnění a doba platnosti musí být zákazníkovi sděleny před nákupem nebo při vydání.

11.2. Karta se uplatňuje zadáním příslušného kódu, případně bezpečnostního kódu, v objednávkovém procesu. Je-li hodnota objednávky vyšší než zůstatek karty, zákazník doplatí rozdíl. Je-li nižší, nevyčerpaný zůstatek zůstává k dispozici po dobu platnosti karty, pokud podmínky konkrétní karty nestanoví výhodnější pravidlo.

11.3. Dárková karta není směnitelná za hotovost, pokud právní předpis nebo individuální dohoda nestanoví jinak. Zákazník je povinen chránit její kód před zneužitím.

11.4. U karty zakoupené spotřebitelem na dálku se právo na odstoupení posuzuje podle skutečné povahy plnění. U elektronického poukazu může jít podle konkrétního nastavení o digitální obsah nebo o poukaz představující nárok na budoucí plnění; samotné elektronické doručení automaticky neznamená zánik práva na odstoupení.

11.5. Při odstoupení od smlouvy nebo reklamaci se vypořádání částky uhrazené dárkovou kartou provede podle zákona a povahy případu. Prodávající nebude bez právního důvodu zadržovat hodnotu, na jejíž vrácení má spotřebitel nárok.

11.6. Pokud systém kartu odmítne, zákazník může kontaktovat podporu a uvést identifikaci karty nebo objednávky. Prodávající ověří její platnost, zůstatek a případnou technickou chybu. Při důvodném podezření na zneužití může být karta dočasně zabezpečena po dobu nezbytného ověření; zákazník bude informován o výsledku.`],
['12. VĚRNOSTNÍ PROGRAM LUVIA POINTS', `12.1. Luvia Points je dobrovolný věrnostní program spojený se zákaznickým účtem „Můj Luvia“. Podle aktuálního nastavení účtu se počet bodů vypočítává jako 1 bod za každých 50 Kč hodnoty zboží v objednávkách, které nebyly zrušeny. Cena dopravy se do základu nezapočítává. Při zrušení objednávky nebo vrácení zboží se body odpovídajícím způsobem opraví.

12.2. Aktuální úrovně programu jsou: Začínáme (0–199 bodů), Luvia Fan (200–499 bodů), Luvia Lover (500–999 bodů) a Luvia VIP (1 000 a více bodů). Úrovně vyjadřují stav věrnostního účtu a samy o sobě nezakládají peněžní pohledávku.

12.3. Zákazník může v zákaznickém účtu vyměnit 50 bodů za jednorázový poukaz na slevu 40 % z hodnoty způsobilého zboží v objednávce. Sleva se počítá pouze z ceny zboží; nevztahuje se na dopravu, poplatky ani jiné vedlejší náklady. Poukaz lze uplatnit pouze jednou, nelze jej směnit za hotovost a po úspěšném použití již není znovu použitelný.

12.4. Poukaz Luvia Points se nesčítá s jinými slevovými kódy ani s dalšími procentními slevami, pokud konkrétní nabídka výslovně nestanoví jinak. Je-li v jedné objednávce více druhů zboží, sleva se vypočítá z hodnoty způsobilého zboží uvedené v košíku.

12.5. Platnost poukazu a případná další omezení budou uvedeny při jeho vytvoření nebo přímo u poukazu v zákaznickém účtu. Pokud platnost není u poukazu uvedena, prodávající ji nemůže dodatečně jednostranně zkrátit.

12.6. Při zrušení objednávky nebo odstoupení od smlouvy se body připsané za vrácené zboží odečtou. Pokud byla sleva z poukazu uplatněna na objednávku, od níž spotřebitel odstoupí v plném rozsahu, bude použitý poukaz nebo odpovídajících 50 bodů obnoven, pokud již nebyl použit jiným způsobem. Při částečném vrácení se body přepočítají podle skutečně ponechaného zboží; peněžní náhrada za body se neposkytuje.

12.7. Body nejsou penězi, nejsou převoditelné na hotovost a nelze je samostatně prodat. Prodávající může pravidla programu změnit pro budoucí období; změna nesmí bez právního důvodu zpětně odejmout již vzniklé a uplatnitelné výhody. O podstatné změně nebo ukončení programu bude zákazník informován přiměřeným způsobem.`],
['13. ZÁKAZNICKÝ ÚČET „MŮJ LUVIA“', `13.1. Zřízení účtu je dobrovolné a zákazník může nakupovat i bez registrace. Při registraci vyplní požadované údaje a nastaví přístupové heslo. Konkrétní dostupné funkce účtu jsou uvedeny přímo v e-shopu.

13.2. Účet může sloužit ke správě osobních údajů a adres, zobrazení objednávek, oblíbených produktů, vlastních kolekcí, preferencí a věrnostních výhod. Uložení produktu mezi oblíbené ani do kolekce nezakládá rezervaci zboží.

13.3. Zákazník odpovídá za ochranu přihlašovacích údajů a je povinen bez zbytečného odkladu oznámit podezření na neoprávněný přístup. Prodávající nebude požadovat sdělení hesla e-mailem ani telefonicky.

13.4. Prodávající může účet nebo jeho funkce dočasně omezit, je-li to nezbytné k ochraně účtu, bezpečnosti systému nebo k prověření konkrétního podezření na zneužití. Opatření musí být přiměřené, časově omezené a nesmí bez právního důvodu zasáhnout do již vzniklých práv zákazníka nebo znemožnit uplatnění reklamace či jiného zákonného nároku.

13.5. Zákazník může požádat o zrušení účtu prostřednictvím podpory. Zrušení účtu nemá vliv na již uzavřené smlouvy ani zákonné povinnosti prodávajícího uchovávat určité údaje. Údaje budou odstraněny nebo anonymizovány, jakmile odpadne právní důvod jejich dalšího uchování.`],
['14. NEPŘEVZETÍ ZÁSILKY', `14.1. Samotné nepřevzetí nebo odmítnutí zásilky bez jednoznačného oznámení prodávajícímu se samo o sobě nepovažuje za odstoupení od smlouvy. Spotřebitel může od smlouvy odstoupit i před převzetím zboží; takové řádné odstoupení nesmí být sankcionováno.

14.2. Pokud zákazník bezdůvodně nepřevezme zásilku a prodávajícímu tím vzniknou skutečné, účelné a doložitelné náklady nebo škoda, může prodávající požadovat jejich náhradu pouze tehdy, pokud pro to existuje právní základ. Prodávající uvede důvod a doloží výši požadované částky.

14.3. Prodávající nebude účtovat automatickou paušální pokutu za nepřevzetí zásilky. Výše případného nároku musí být přiměřená a prodávající je povinen přijmout rozumná opatření ke zmírnění škody. Uplatnění zákonného práva na odstoupení nezakládá nárok na náhradu nákladů za nepřevzetí.

14.4. Při opakovaném bezdůvodném nepřebírání zásilek může prodávající u budoucích objednávek nabídnout pouze přiměřené platební nebo dodací možnosti, například platbu předem, pokud tím neporuší právní předpisy ani zákazníka nediskriminuje.`],
['15. ZNEUŽITÍ E-SHOPU, ÚČTU A OCHRANA OSOB', `15.1. Zákazník nesmí využívat e-shop k podvodům, neoprávněnému přístupu, útokům na infrastrukturu, automatizovanému zahlcování, manipulaci s objednávkami nebo neoprávněnému získávání slev a poukazů.

15.2. Při konkrétním a odůvodněném podezření na zneužití může prodávající přijmout přiměřené bezpečnostní opatření, například vyžádat si ověření objednávky, dočasně zabezpečit účet nebo odmítnout zjevně podvodný požadavek. Zákazník bude podle okolností informován o důvodu a dalším postupu.

15.3. Samotná existence dluhu, záznamu v registru nebo exekuce není automatickým důvodem k odmítnutí běžného nákupu. Prodávající neprovádí plošné lustrování zákazníků ve veřejných registrech jako běžnou podmínku nákupu. Případné ověření konkrétní objednávky musí mít právní základ, legitimní účel a být nezbytné a přiměřené.

15.4. Prodávající netoleruje výhrůžky, fyzické napadání, krádeže, úmyslné poškozování majetku ani jiné protiprávní jednání. Při bezprostředním ohrožení může ukončit osobní jednání, vyzvat osobu k opuštění prostor a podle závažnosti přivolat Policii ČR. Náhradu škody lze požadovat pouze v rozsahu stanoveném právními předpisy.

15.5. Při osobní konzultaci zákazník bez souhlasu personálu nemanipuluje s technickým, elektrickým, bezpečnostním ani sanitárním zařízením provozovny a respektuje pokyny personálu. Po skončení konzultace opustí prostory určené pro zákazníky, pokud nebylo dohodnuto jinak.`],
['16. KONZULTACE, SVATEBNÍ ZAKÁZKY A INSTALACE', `16.1. Orientační ceny konzultací: online 30 minut 400 Kč, online 60 minut 700 Kč, osobní 90 minut 1 000 Kč. Svatební konzultace a návrhy dekorací na míru začínají na 1 000 Kč. Rozhodující je individuální nabídka potvrzená zákazníkem.

16.2. Termín konzultace se sjednává předem. Pokud zákazník požádá o zahájení služby před uplynutím zákonné lhůty pro odstoupení, použijí se pravidla uvedená v článku 8.

16.3. U svatební zakázky může prodávající požadovat zálohu, pokud je její výše, splatnost a účel uveden v individuální nabídce nebo smlouvě. Záloha není automaticky nevratnou smluvní pokutou; její vypořádání se řídí smlouvou a právními předpisy.

16.4. Rozsah instalace, termín, místo, odpovědnost za převzetí a ochranu dekorací a případné další náklady budou sjednány individuálně. Prodávající neodpovídá za škodu způsobenou třetí osobou nebo okolnostmi mimo jeho kontrolu v rozsahu, v jakém se této odpovědnosti může podle zákona zprostit.`],
['17. OCHRANA OSOBNÍCH ÚDAJŮ', `17.1. Osobní údaje jsou zpracovávány v souladu s GDPR a dalšími příslušnými právními předpisy, zejména za účelem vyřízení objednávky, dodání zboží, vedení zákaznického účtu, komunikace, reklamací, plnění zákonných povinností a ochrany právních nároků.

17.2. Podrobné informace o správci, účelech a právních základech zpracování, příjemcích, době uchování a právech subjektů údajů jsou uvedeny v samostatném dokumentu „Ochrana osobních údajů“.

17.3. Zasílání obchodních sdělení se řídí samostatnými pravidly a příslušnými právními předpisy. Zákazník může souhlas odvolat nebo se z odběru odhlásit způsobem uvedeným v obchodním sdělení.`],
['18. MIMOSOUDNÍ ŘEŠENÍ SPORŮ', `18.1. Spotřebitel se může se stížností obrátit na prodávajícího prostřednictvím uvedených kontaktních údajů.

18.2. Nedojde-li k vyřešení spotřebitelského sporu dohodou, může spotřebitel za podmínek stanovených právními předpisy podat návrh na mimosoudní řešení sporu u České obchodní inspekce (ČOI), Ústřední inspektorát – oddělení ADR, Štěpánská 15, 120 00 Praha 2, web: https://coi.gov.cz/informace-o-adr/. Návrh je třeba podat ve lhůtách stanovených právními předpisy.

18.3. Tím není dotčeno právo spotřebitele obrátit se na soud nebo jiný příslušný orgán.`],
['19. ZÁVĚREČNÁ USTANOVENÍ', `19.1. Tyto obchodní podmínky se řídí právním řádem České republiky.

19.2. Pokud se některé ustanovení ukáže jako neplatné nebo neúčinné, nemá to vliv na ostatní ustanovení, lze-li je oddělit.

19.3. Pro konkrétní smlouvu je rozhodující znění obchodních podmínek účinné v době jejího uzavření, ledaže se strany dohodnou jinak nebo právní předpis stanoví jinak.

19.4. Prodávající může obchodní podmínky měnit pro budoucí smlouvy. Změny se nedotýkají práv a povinností vzniklých za účinnosti předchozího znění.

19.5. Tyto obchodní podmínky jsou účinné od 6. 12. 2026.`]
] as const;

export const TermsPage: React.FC = () => {
  const { setPage } = useApp();
  return <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
    <button onClick={() => setPage('cart')} className="inline-flex items-center gap-2 text-xs font-semibold text-[#8C7355] hover:underline mb-6"><ArrowLeft className="w-4 h-4" />Zpět do košíku</button>
    <div className="bg-white rounded-3xl border border-[#E8DFC8] shadow-sm overflow-hidden">
      <header className="bg-[#2D2723] text-white p-7 sm:p-10"><div className="flex items-center gap-3 text-[#C5A880] text-xs font-bold uppercase tracking-[0.2em]"><FileText className="w-5 h-5" />Právní dokument</div><h1 className="font-editorial text-3xl sm:text-5xl font-bold mt-3">Obchodní podmínky</h1><p className="text-[#D8CEC3] text-sm mt-3">Luvia Decor · Platné a účinné od: 6. 12. 2026</p></header>
      <article className="p-6 sm:p-10 space-y-9">{sections.map(([title, text]) => <section key={title}><h2 className="font-editorial text-xl sm:text-2xl font-bold text-[#2D2723] mb-3">{title}</h2><div className="text-sm leading-7 text-[#5C5046] whitespace-pre-line">{text}</div></section>)}
        <section className="pt-4 border-t border-[#E8DFC8]"><h2 className="font-editorial text-xl sm:text-2xl font-bold text-[#2D2723] mb-4">VZOROVÝ FORMULÁŘ PRO ODSTOUPENÍ OD SMLOUVY</h2><div className="bg-[#FAF8F5] rounded-2xl border border-[#E8DFC8] p-5 sm:p-7 text-sm leading-7 text-[#5C5046] whitespace-pre-line">{`Adresát:
Ladislav Pekárek / Luvia Decor
U Rejdiště 3732/15
767 01 Kroměříž
Česká republika
E-mail: podpora@luvia-decor.cz

OZNÁMENÍ O ODSTOUPENÍ OD SMLOUVY

Tímto oznamuji, že odstupuji od smlouvy uzavřené prostřednictvím internetového obchodu Luvia Decor.

Číslo objednávky: ....................................................
Datum objednání: ....................................................
Datum převzetí zboží / zahájení služby: ....................................................
Jméno a příjmení: ....................................................
Adresa: ....................................................
E-mail: ....................................................
Telefon: ....................................................
Zboží / služba / digitální obsah: ....................................................
Datum: ....................................................
Podpis (pouze při zaslání v listinné podobě): ....................................................`}</div></section>
      </article>
    </div>
  </div>;
};
