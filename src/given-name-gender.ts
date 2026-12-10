/**
 * The sex a given name says, where it says one (spec 178, K1.3).
 *
 * Adding a relative by hand, the dialog can preset Male or Female from the
 * given name typed: "Anežka" is a woman, "Josef" a man. Only names whose sex
 * is the same in every language of the registers count — Czech, German,
 * English, Polish and the Latin of the parish books (plus the commonest
 * Italian ones). A name that is a man's in one language and a woman's in
 * another (Andrea, Nicola, Simone), or that both carry (Alex, Kim, Sasha), is
 * left out and says nothing: the sex stays Unknown.
 *
 * Keys are the name without accents and case (givenNameKey). The first word
 * of a given name decides: "Jan Maria" is a man, "Maria Anna" a woman.
 * To add a name: put it into its line below and into the unit test.
 */

/** A man's name in every language of the registers. */
const MALE = `
    Adam Adolf Albín Aleš Alexandr Alfons Alfréd Alois Antonín Arnošt Artur Augustin Bartoloměj Bedřich Benedikt Benjamin
    Blahoslav Bohdan Bohumil Bohumír Bohuslav Boleslav Bonifác Bořek Bořivoj Bronislav Bruno Ctibor Ctirad Cyril Čeněk
    Čestmír Dalibor Daniel David Dobromil Dobroslav Dominik Drahomír Drahoslav Dušan Eduard Emanuel Emil Erik Evžen
    Ferdinand Filip Florián František Gabriel Hanuš Havel Hostivít Hubert Hugo Hynek Ignác Igor Ivan Ivo Jakub Jan Jáchym
    Jaromír Jaroslav Jeroným Jindřich Jiří Jonáš Josef Jarmil Kamil Karel Kazimír Kristián Kryštof Kvido Ladislav Leopold
    Leoš Libor Lubomír Lubor Luboš Luděk Ludvík Lukáš Lumír Marcel Marek Martin Matěj Matouš Matyáš Medard Metoděj Michal
    Mikoláš Mikuláš Milan Miloš Miloslav Miroslav Mojmír Norbert Oldřich Ondřej Oskar Otakar Ota Otto Pankrác Pavel
    Petr Prokop Přemysl Radek Radim Radomír Radoslav Radovan Rostislav Rudolf Řehoř Samuel Servác Silvestr Slavomír
    Soběslav Stanislav Svatopluk Svatoslav Šebestián Šimon Štěpán Tadeáš Teodor Tobiáš Tomáš Vavřinec Václav Valentin
    Vendelín Věroslav Viktor Vilém Vincenc Vít Vítězslav Vladimír Vladislav Vlastimil Vojtěch Vratislav Zachariáš Zbyněk
    Zbyšek Zdeněk Zdislav Zikmund Jaromil Jeremiáš Kašpar Melichar Baltazar Ambrož Benedikt Blažej Ditmar Eliáš Emerich
    Ervín Gustav Heřman Hostimil Izidor Jeroným Jonatán Julius Kliment Kornel Kosmas Lambert Lev Linhart Ludomír Lukas
    Mates Matouš Maxmilián Mečislav Miloň Mirek Mstislav Nikolas Oliver Patrik Pravoslav Rafael Robert Roman Roland
    Řehoř Sebastián Stanislav Štefan Teofil Tibor Timotej Valdemar Vasil Vavřinec Viliam Vilibald Vojen
    Vratislav Zdenko Zoltán Honza Pepa Pepík Franta Tonda Vašek Jirka Standa Kuba Vojta Ondra Fanda Lojza Vláďa
    Albrecht Alfred Andreas Anton Armin Arnold Arthur August Axel Bernd Bernhard Berthold Burkhard Christian Christoph
    Clemens Konrad Detlef Detlev Dieter Dietrich Dirk Eberhard Eckhard Egon Engelbert Erhard Erich Ernst Erwin Eugen Ewald
    Felix Frank Franz Friedrich Fritz Georg Gerd Gerhard Gernot Gottfried Gotthard Gottlieb Gregor Günter Günther Gunther
    Hans Harald Hartmut Heiko Heinrich Heinz Helmut Helmuth Herbert Hermann Horst Ingo Jakob Joachim Johann Johannes Jörg
    Jürgen Karl Karlheinz Klaus Knut Kurt Leonhard Lorenz Lothar Ludwig Lutz Manfred Markus Matthias Max Maximilian
    Michael Moritz Olaf Otmar Ottmar Ottokar Paul Peter Philipp Rainer Reinhard Reinhold Richard Rolf Rüdiger Sebastian
    Siegfried Sigmund Siegmund Stefan Stephan Thomas Thorsten Torsten Ulrich Uwe Volker Walter Walther Werner Wilhelm
    Willi Willy Wolfgang Wolfram Xaver Wendelin Bodo Waldemar Gebhard Hieronymus Ignaz Kaspar Melchior Balthasar Veit
    Vinzenz Wenzel Wenzl Matthäus Bartholomäus Benno Gerold Gisbert Hagen Theodor Tobias Hannes Jens Lars Malte Niklas
    Nils Ole Sven Timo Till Tim Tom Henning Hinrich Jost Kilian Korbinian Leon Lennart Finn Jonas Elias Ben Luis Noah Theo
    Matteo Mats Hendrik Henrik Gerrit Jannik Dennis Marco Mario Pascal Patrick Steffen Sören Gunnar Arne Björn Fabian
    Julian Kevin Marvin Nico Nicolai Nikolai Nikolaus Konstantin Leopold Wigand Wilfried Winfried Hartwig Ludger Meinrad
    Ruprecht Rupert Siegbert Ansgar Adalbert Alwin Amadeus Arno Benedikt Bertram Carsten Christof Claus Dietmar Eckart
    Edmund Egbert Elmar Emmerich Erasmus Ferdinand Florian Fridolin Gottlob Guido Günter Hubertus Ingolf Jochen Kaspar
    Klemens Kuno Leberecht Lukas Magnus Mathias Michel Nepomuk Oswald Otfried Pankraz Quirin Raimund Reiner Roderich
    Sepp Severin Sixtus Theobald Traugott Udo Ulf Ulrich Urban Valentin Vitus Wendel Wigbert Wolf Wunibald Zacharias
    Aaron Abraham Adrian Alan Albert Alexander Allen Andrew Anthony Archibald Arnold Austin Barry Bernard Bradley Brandon
    Brian Bruce Bryan Calvin Carl Cecil Charles Christopher Clarence Clifford Clyde Colin Craig Curtis Darren Dean Derek
    Donald Douglas Duncan Dwight Earl Edgar Edward Edwin Elmer Eric Ernest Eugene Everett Floyd Francis Franklin Frederick
    Gary Geoffrey George Gerald Gilbert Gordon Graham Gregory Harold Harry Harvey Henry Horace Howard Hugh Isaac Jack
    Jacob James Jason Jeffrey Jeremy Jerome John Jonathan Joseph Joshua Kenneth Keith Lawrence Leonard Leroy Lewis Lloyd
    Louis Luke Malcolm Mark Matthew Maurice Melvin Nathan Nathaniel Neil Nicholas Norman Percy Philip Ralph Raymond
    Reginald Roger Ronald Roy Russell Scott Stanley Stephen Steven Stuart Theodore Timothy Victor Vincent Warren Wayne
    Wilfred William Willis Zachary Harrison Ethan Mason Logan Liam Aiden Caleb Connor Dylan Gavin Hunter Ian Isaiah Jake
    Jared Joel Josiah Justin Kyle Landon Levi Owen Seth Tyler Wyatt Elijah Brayden Colton Cooper Dominic Easton Evan Grant
    Jaxon Kaleb Leo Lincoln Miles Nolan Wesley Xavier Ezekiel Silas Jasper Rufus Ambrose Jeremiah Ebenezer Ezra Hezekiah
    Jedediah Obadiah Thaddeus Zebulon Mordecai Amos Asa Enoch Ephraim Gideon Hiram Jethro Lemuel Micah Reuben Simeon
    Solomon Uriah Zachariah Absalom Barnabas Bartholomew Cornelius Cuthbert Godfrey Humphrey Lancelot Luther Marcus
    Mortimer Ninian Octavius Percival Phineas Septimus Sylvester Ulysses Wilbur Willard Wilfrid Wilmer Woodrow Chester
    Elbert Homer Irving Lester Lowell Lyle Marshall Merle Milton Morris Ned Orville Otis Roscoe Sherman Virgil Wallace
    Wendell Billy Bobby Danny Johnny Jimmy Tommy Timmy Eddie Freddy Benny Teddy Archie Alfie Arlo Ashton Barney Basil
    Bertie Bertram Byron Clement Conrad Dexter Elliot Elliott Ernie Everett Fletcher Garrett Gerard Giles Glenn Harley
    Hector Herbert Jeffery Jonah Jude Kenny Kirk Lance Larry Lionel Lucius Marvin Maxwell Nigel Oswald Perry Preston
    Quentin Randall Randolph Raphael Rex Rodney Roland Ross Royce Rudolph Salomon Shane Simon Spencer Stewart Terence Tobias
    Travis Trevor Vaughn Wade Walker Winston Zane Abel Alec Alonzo Alvin Ansel Augustus Benedict Brendan Clayton Damon
    Dudley Emmett Ethan Fergus Forrest Gareth Gregor Harris Hayes Jarvis Kendrick Kenneth Lambert Lorenzo Manuel Mathew
    Neville Norris Ollie_ Osborne Philemon Raleigh Rodger Sheldon Sterling Theo Thurston Tristan Vernon Wilson Zachery
    Adrian Aleksander Aleksy Ambroży Andrzej Antoni Arkadiusz Bartłomiej Bartosz Benedykt Bogdan Bogumił Bogusław
    Bolesław Bronisław Cezary Czesław Damian Dariusz Dawid Edmund Edward Eugeniusz Feliks Franciszek Fryderyk Grzegorz
    Gustaw Henryk Hieronim Ignacy Ireneusz Jacek Janusz Jarosław Jerzy Józef Juliusz Kacper Karol Kazimierz Kornel
    Krystian Krzysztof Leszek Lucjan Ludwik Łukasz Maciej Maksymilian Marcin Mariusz Mateusz Michał Mieczysław Mikołaj
    Miłosz Mirosław Patryk Paweł Piotr Przemysław Radosław Rafał Remigiusz Ryszard Seweryn Sławomir Stanisław Szczepan
    Szymon Tadeusz Tomasz Tymoteusz Wacław Walenty Wawrzyniec Wiesław Wiktor Wincenty Witold Władysław Włodzimierz
    Wojciech Zbigniew Zdzisław Zenon Zygmunt Ksawery Teofil Tytus Bernard Bonifacy Dionizy Emilian Euzebiusz Fabian
    Florian Gerard Hilary_ Hipolit Innocenty Izydor Jędrzej Joachim Konstanty Kajetan Klemens Kryspin Lech Leon Longin
    Ludomir Marceli Maurycy Metody Mścisław Narcyz Nikodem Olgierd Onufry Pius Polikarp Protazy Racibor Roch Romuald
    Sebastian Serafin Sylwester Tymon Urban Wit Witosław Zachariasz Ziemowit Zbysław Bożydar Dobiesław Kazimir Mieszko
    Joannes Ioannes Johannes Josephus Wenceslaus Venceslaus Franciscus Carolus Georgius Antonius Adalbertus Bartholomaeus
    Bernardus Christophorus Casparus Laurentius Leopoldus Ludovicus Nicolaus Paulus Petrus Procopius Sigismundus Stephanus
    Thaddaeus Valentinus Vitus Wolfgangus Fridericus Henricus Ignatius Vincentius Florianus Augustinus Benedictus
    Dominicus Fabianus Gregorius Joachimus Leonardus Marcus Matthaeus Mauritius Norbertus Philippus Rudolphus Sebastianus
    Udalricus Urbanus Adamus Aegidius Albertus Alexius Ambrosius Blasius Bonifacius Clemens Cyrillus Damianus Eduardus
    Ferdinandus Gallus Gotthardus Hubertus Isidorus Jacobus Julius Kilianus Lambertus Lucas Marcellus Methodius
    Nepomucenus Onuphrius Oswaldus Pancratius Rochus Severinus Silvester Xaverius Aloysius Aloisius Andreas Anselmus
    Arnoldus Bernhardus Bohuslaus Carolus Cajetanus Conradus Emericus Erasmus Eustachius Felicianus Godefridus Hieronymus
    Hyacinthus Innocentius Jodocus Josephus Laurentius Leo Liborius Ludovicus Martinus Mathias Matthias Maximilianus
    Nicolaus Patritius Paulinus Romanus Sigismundus Simon Stanislaus Thomas Tobias Wenceslaus Wilhelmus
    Wolfgangus Ladislaus Boleslaus Bohuslaus Jaroslaus Miroslaus Venceslaus Wratislaus Wenceslaus
    Giuseppe Giovanni Francesco Luigi Pietro Paolo Antonio Carlo Alessandro Lorenzo Matteo Riccardo Roberto Salvatore
    Vincenzo Domenico Enrico Federico Giacomo Giorgio Leonardo Massimo Raffaele Sergio Stefano Umberto Vittorio Alberto
    Angelo Dario Fabio Franco Gianni Renato Rocco Sandro Tommaso Pierre Jacques Henri Marcel Philippe
`;

/** A woman's name in every language of the registers. */
const FEMALE = `
    Adéla Adriana Agáta Alena Alžběta Amálie Anastázie Anděla Anežka Anna Antonie Apolena Barbora Bára Blanka Blažena
    Bohdana Bohumila Bohuslava Božena Bronislava Cecílie Dagmar Daniela Darina Denisa Dobromila Dominika Dorota
    Drahomíra Drahoslava Edita Eleonora Eliška Ema Emilie Erika Ester Eva Evelína Františka Gabriela Hana Hedvika Helena
    Hermína Ilona Irena Iva Ivana Ivona Jana Jarmila Jaromíra Jaroslava Jindřiška Jiřina Johana Josefa Julie Justýna
    Kamila Karla Karolína Kateřina Klára Kristina Kristýna Kunhuta Lenka Libuše Linda Lucie Ludmila Lýdie Magdalena
    Mahulena Marcela Marie Markéta Marta Martina Matylda Michaela Milada Milena Miloslava Miroslava Monika Naděžda
    Natálie Nela Nikol Nina Olga Otýlie Pavla Pavlína Petra Petronela Radka Radmila Regina Renata Romana Rozálie Růžena
    Sabina Silvie Simona Soňa Stanislava Světla Svatava Šárka Štěpánka Taťána Tereza Terezie Valerie Vanda Vendula Věra
    Veronika Viktorie Vilemína Vladimíra Vlastimila Zdenka Zdeňka Zita Zuzana Žofie Aloisie Anastazie Antonína Aurelie
    Bětuška Bohumíra Dorotea Elena Emílie Gertruda Hermína Hortenzie Jaroslava Jitka Jolana Julie Kamila Kornelie Leona
    Leontýna Ludmila Luisa Magda Mariana Marianna Matylda Mirka Nataša Neli Ofélie Oldřiška Otilie Pavlína Rosálie
    Rút Rút Sára Sidonie Sofie Stela Svatoslava Šarlota Taťána Teodora Uršula Valburga Vendulka Viola Vlasta_ Vratislava
    Xenie Zlata Zora Zoe Žaneta Anička Andula Mařenka Marjánka Barunka Kačenka Lidmila Mariána Johanka Apolonie Anežka
    Adelheid Agathe Agnes Alma Amalie Angelika Anja Anke Annegret Anneliese Annemarie Antje Auguste Babette Barbara Beate
    Bettina Bianka Birgit Brigitte Brunhilde Carola Charlotte Christa Christel Christiane Christine Clara Cornelia Doris
    Dorothea Edeltraud Edith Elfriede Elisabeth Elke Ella Elsa Else Emma Erna Frieda Friederike Gerda Gertrud Gisela
    Grete Gretel Gudrun Hanna Hannelore Hedwig Heide Heidi Heike Helene Helga Herta Hertha Hildegard Hilde Ilse Ines Inge
    Ingeborg Ingrid Irene Irma Irmgard Jutta Karin Katharina Kathrin Katja Klara Kunigunde Liesel Lieselotte Lina Lisa
    Lotte Luise Margarete Margot Margit Maria Marianne Marlene Martha Mathilde Melanie Nadine Paula Renate Rosa Rosemarie
    Ruth Sabine Sandra Sieglinde Sigrid Silke Sophie Stefanie Susanne Theresa Therese Ulrike Ursula Ute Uta Waltraud
    Wilhelmine Wiebke Yvonne Franziska Johanna Josefine Kreszenz Walburga Ottilie Crescentia Afra Notburga Rosina
    Annette Antonia Bärbel Dörte Gerlinde Gundula Hermine Isolde Kerstin Lena Leonie Mia Nele Svenja Tanja Ulla Anneke
    Wilma Adele Annelie Annika Bernadette Brunhild Cäcilie Dora Elfi Elli Elfriede Emilia Erika Ernestine Eva Gabriela
    Genoveva Gesine Gretchen Hedda Henriette Ida Irmtraud Jacqueline Josepha Juliane Karoline Katarina Klothilde Leni
    Liane Lieselott Lotti Luzia Magdalene Mareike Marga Margareta Margarethe Maria Mechthild Minna Nicole Olga Petra
    Philippine Regine Resi Roswitha Sibylle Sophia Susanna Thea Theresia Trude Trudi Ulrike Vera Veronika Viktoria
    Walpurga Wanda Wiltrud Elisabetha Ottilia Mathilda Rosalia Rosalie Kunigunda Walburgis Gertraud Hildegunde Irmela
    Abigail Ada Adelaide Alice Alison Amanda Amber Amelia Amy Angela Ann Anne Annie Audrey Beatrice Bertha Betty Brenda
    Bridget Brittany Caroline Catherine Cheryl Christina Claire Constance Cynthia Daisy Deborah Debra Diana Diane Donna
    Dorothy Edna Eleanor Elizabeth Ellen Eliza Eloise Elsie Emily Esther Ethel Eunice Faith Florence Frances Gertrude
    Gladys Grace Gwendolyn Hannah Harriet Hazel Heather Helen Henrietta Isabel Isabella Jane Janet Janice Jennifer
    Jessica Joanne Josephine Joyce Judith Judy Julia Karen Katherine Kathleen Kathryn Laura Lauren Lillian Lois Lorraine
    Louise Lucy Lydia Mabel Madeline Margaret Marjorie Mary Matilda Maud Maude Megan Melissa Mildred Minnie Miriam Molly
    Nancy Naomi Natalie Nellie Nora Olive Olivia Pamela Patricia Pauline Pearl Penelope Phyllis Priscilla Rachel Rebecca
    Rhoda Rita Rose Rosemary Sally Samantha Sarah Sharon Sheila Shirley Stella Stephanie Susan Sylvia Teresa Victoria
    Violet Virginia Wilhelmina Winifred Ava Chloe Hailey Lily Madison Scarlett Sofia Aria Layla Zoey Leah Savannah Ellie
    Aurora Bessie Hattie Lula Myrtle Nettie Effie Etta Fannie Flora Georgia Hester Hilda Hope Inez Iris Jemima Josie Kate
    Katie Letitia Lettie Lottie Lucinda Mae Mamie May Mercy Millie Mollie Nell Patience Prudence Rosalind Sadie Susannah
    Tabitha Temperance Verity Viola Zelda Augusta Cora Delia Elvira Emeline Fanny Flossie Geneva Hallie Ina Isla Janie
    Jennie Lillie Lizzie Lorena Loretta Lucille Maxine Melba Nola Ophelia Polly Rena Rosetta Roxanne Selma Sybil Tillie
    Trudy Una Velma Verna Winnie Abby Agatha Alberta Alexandra Alexis_ Alicia Allison Alma Alyssa Anastasia Andrea_
    Angelina Anita Annabel Annabelle Antoinette Arabella Ariana Arlene Barbara Belinda Bernice Bethany Brianna Brooke
    Camilla Candace Carla Carmen Carolyn Cassandra Catalina Cecilia Celeste Celia Charity Charlene Christy Clarissa
    Claudia Colleen Crystal Daphne Darlene Dolores Edwina Elaine Eileen Elise Ella Ellie Eloise Erin Estelle Eugenia
    Evangeline Felicity Fiona Francine Freda Gabrielle Gail Genevieve Georgiana Geraldine Gillian Ginger Gloria Gwen
    Harriett Heidi Helena Hermione Imogen Ingrid Irene Isabelle Ivy Jasmine Jeanette Jeannette Jenna Jessamine Jill Joy
    Juliana Juliet June Justine Katrina Kayla Kimberly Kristen Kristin Lacey Laurel Leona Lilian Lillie Linda Lisa
    Loraine Lorna Lucia Lucille Lynette Madeleine Magdalene Mandy Marcia Margery Marguerite Maria Marianne Marie Marilyn
    Marina Marlene Martha Maureen Meredith Michelle Millicent Mirabel Miranda Monica Muriel Myra Nadia Nanette Nicole
    Noreen Norma Octavia Odette Olga Pansy Paula Peggy Philippa Phoebe Rachael Ramona Regina Renee Rhonda Roberta Rosalie
    Rosanna Rosemarie Roxana Ruby Ruth Sabrina Sandra Serena Sophie Stacey Susanna Suzanne Tamara Tanya Tiffany Valerie
    Vanessa Vera Veronica Wendy Yolanda Zoe Lilly Jade Ruby Evie Freya Poppy Daisy Maisie Phoebe Isabel Rosie Esme
    Agata Agnieszka Aleksandra Alicja Alina Aniela Antonina Apolonia Beata Bogumiła Bogusława Bożena Bronisława Celina
    Czesława Danuta Dorota Edyta Elżbieta Ewa Ewelina Felicja Franciszka Genowefa Grażyna Halina Henryka Iwona Izabela
    Jadwiga Janina Joanna Jolanta Józefa Justyna Karolina Katarzyna Kazimiera Klaudia Kinga Krystyna Leokadia Lidia
    Lucyna Ludwika Małgorzata Marianna Marzena Michalina Mirosława Natalia Paulina Rozalia Stanisława Stefania Sylwia
    Urszula Weronika Wiesława Wiktoria Wioletta Władysława Zdzisława Zofia Zuzanna Teodora Tekla Petronela Bogna Maja
    Zenobia Adela Ludmiła Marzanna Agnieszka Albina Aurelia Bernadeta Blandyna Celestyna Cecylia Dobrosława Eleonora
    Eugenia Felicyta Gertruda Hildegarda Honorata Hortensja Ilona Jagoda Jagna Julianna Kamila Konstancja Kunegunda
    Lilianna Magdalena Malwina Marcjanna Marcelina Matylda Melania Nadzieja Oliwia Otylia Pelagia Salomea Scholastyka
    Serafina Sabina Teofila Tereza_ Wacława Walentyna Wanda Wincentyna Zenona Zyta Żaneta Ksenia Dagmara
    Anna Maria Catharina Catherina Elisabetha Theresia Dorothea Apollonia Francisca Josepha Joanna Veronica Susanna Eva
    Margaretha Margarita Ursula Regina Cunegundis Ottilia Walburga Gertrudis Ludmilla Anastasia Aloisia Benedicta
    Caecilia Christina Euphrosina Eleonora Juliana Justina Monica Petronella Salome Scholastica Thecla Wilhelmina
    Carolina Paulina Philippina Marianna Mariana Lucia Hedwiga Judith Emerentia Genovefa Crescentia Afra Thekla
    Agatha Agnes Barbara Clara Elisabeth Helena Magdalena Rosalia Sophia Victoria Antonia Barbara Brigitta Cordula
    Dorothea Francisca Johanna Josepha Juliana Leopoldina Magdalena Maximiliana Rosina Sabina Theresia Ursula Wenceslava
    Giulia Francesca Chiara Giovanna Paola Giuseppina Federica Sara Silvia Valentina Alessandra Bianca Caterina Concetta
    Elisa Gabriella Ilaria Lorenza Lucrezia Margherita Raffaella Roberta Teresa Vittoria Carla Cristina
`;

/**
 * Names that are a man's in one language and a woman's in another, or both
 * at once. Never in the lists above (a test watches); listed so a later
 * addition finds them already decided.
 */
export const AMBIGUOUS_GIVEN_NAMES: readonly string[] = (`
    Alex Alexis Andrea Ari Ali Ariel Ashley Aubrey Avery Billie Bobbie Camille Cameron Carol Casey Charlie Chris Claude
    Courtney Dale Dana Daniele Darcy Dominique Eden Eike Eli Elia Ellis Evelyn Frankie Gabriele Harper Hayden Helge
    Hilary Ira Jackie Jamie Jean Jesse Jessie Jo Joan Jody Jordan Jona Joscha Kai Kelly Kerry Kim Kris Lada Lee Leigh
    Leslie Lindsay Lou Luca Lynn Marian Marion Maxi Michele Mika Mischa Misha Míša Morgan Nicola Nikita Nikola Noa Noel
    Ola Ollie Parker Pat Quinn Reese Rene René Riley Robin Rory Rowan Sam Sasha Sascha Saša Shannon Sidney Simone Skylar
    Sydney Taylor Terry Toni Tracy Uli Valery Vanja Vivian Vlasta Beverly Cecil_
`).split(/\s+/).filter(n => n && !n.endsWith('_'));

/** A given name's key: no accents, no case (ł, ø and ß spelled out). */
export function givenNameKey(raw: string): string {
    return raw
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/ł/g, 'l').replace(/Ł/g, 'l').replace(/ø/gi, 'o').replace(/ß/g, 'ss')
        .toLowerCase()
        .trim();
}

/** Names in both lists (a mistake in the lists; dropped, and a test keeps this empty). */
export const GIVEN_NAME_LIST_CONFLICTS: string[] = [];

function buildTable(): Record<string, 'male' | 'female'> {
    const table: Record<string, 'male' | 'female'> = Object.create(null);
    const ambiguous = new Set(AMBIGUOUS_GIVEN_NAMES.map(givenNameKey));
    const words = (list: string): string[] => list.split(/\s+/).filter(w => w && !w.endsWith('_'));
    const male = new Set(words(MALE).map(givenNameKey));
    const female = new Set(words(FEMALE).map(givenNameKey));
    for (const key of male) {
        if (female.has(key)) GIVEN_NAME_LIST_CONFLICTS.push(key);
        else if (!ambiguous.has(key)) table[key] = 'male';
    }
    for (const key of female) {
        if (!male.has(key) && !ambiguous.has(key)) table[key] = 'female';
    }
    return table;
}

/** Given name (its key) → the sex it says; only names that say one. */
export const GIVEN_NAME_GENDER: Readonly<Record<string, 'male' | 'female'>> = buildTable();

/**
 * The sex a given name says, or null where it says none (an empty name, a
 * name of either sex, a name not in the list). The first word decides:
 * "Jan Maria" → male; "Anna-Lena" → female.
 */
export function guessGender(firstName: string): 'male' | 'female' | null {
    const first = (firstName ?? '').trim().split(/[\s\-–‐,;/()"„“”'.]+/u).find(Boolean);
    if (!first) return null;
    return GIVEN_NAME_GENDER[givenNameKey(first)] ?? null;
}
