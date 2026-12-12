# Accrochage de la halle — maquette du 5 décembre 2026

Actualisation du 11 décembre : la collection comprend désormais 32 affiches (dont deux variantes d’un même travail), réparties entre 12 panneaux sur socles, 14 aux murs et 6 suspensions. Le mur central porte sept affiches. L’îlot de trois panneaux utilise un décalage moins profond pour garder tous les arrêts accessibles. Les captures et descriptions du 5 décembre ci-dessous documentent l’accrochage initial ; le [plan actuel](img/hall-hanging-plan-december11.svg) présente la disposition mise à jour.

La halle a été relevée à partir des cinq GLB réellement chargés dans le navigateur : vues de l’entrée et du fond, élévations des quatre côtés, coupe horizontale et rayons sur les surfaces. Le repère Three.js utilise X dans la longueur, Y en hauteur et Z dans la largeur. L’entrée de visite est côté X positif ; le mur plein se trouve côté Z négatif, les baies côté Z positif.

![Vue depuis l’entrée](img/hall-hanging-overview.jpg)

## Composition réalisée

| Implantation | Affiches | Disposition |
| --- | ---: | --- |
| Sur socles | 11 | Cinq îlots de deux panneaux et un panneau supplémentaire à 45° devant le mur central |
| Aux murs | 12 | Deux sous la mezzanine, cinq dans trois groupes sur le mur central, cinq sur le mur de briques côté entrée dont une en hauteur |
| Suspendues | 6 | Trois groupes de deux, en retrait des fenêtres, avec hauteurs et orientations variées |

Le mur central reste allégé de quatre affiches, transférées sur le mur de briques côté entrée. Les deux contributions auparavant isolées sur le pan plein du fond rejoignent les zones proposées : une sur socle devant le mur central, l’autre en hauteur sur le mur de briques. Les 27 autres affiches conservent leurs emplacements.

Toutes les contributions ont la même hauteur d’image (environ 1,84 m pour les 29 affiches actuelles), leurs proportions étant conservées. Les panneaux au sol sont verticaux. Le cadre se prolonge jusqu’au sol par un bloc plein de 15 cm de haut, de même largeur et de même épaisseur (8 cm). Cadre et socle constituent un seul volume continu, sans pieds ni semelle débordante. Les suspensions rejoignent le plafond par deux câbles dont la longueur est calculée par intersection avec la toiture.

Le calcul garantit au moins un tiers d’affiches au sol lorsque le nombre d’affiches change. La distribution reste déterministe ; la hauteur commune se réduit si la densité augmente. Les quotas, baies et orientations sont définis dans `docs/js/hall-layout.js`.

![Plan d’accrochage](img/hall-hanging-plan.svg)

La bande centrale de cinq mètres reste dégagée. Les deux travées de la mezzanine ont été distinguées pour éviter le poteau intermédiaire. L’escalier (X entre environ −12 et −6, contre le mur plein) reste libre. Les groupes du mur central ont été resserrés à l’intérieur des travées pour éviter les poteaux, puis abaissés sous les luminaires après contrôle des lignes de visée.

![Vue depuis le fond](img/hall-hanging-reverse.jpg)

## Rééquilibrage des murs

Le grand mur central ne porte plus que cinq affiches, espacées en trois groupes. Quatre contributions précédemment placées sur ce mur rejoignent les deux groupes du mur de briques à X = 19,78, face à la halle. La grille d’aération et les installations électriques restent visibles. Les cadrages de visite sont adaptés à cette orientation perpendiculaire.

![Mur central allégé](img/hall-central-wall-open.jpg)

![Nouveaux groupes sur le mur de briques](img/hall-brick-wall-hanging.jpg)

Le pan du fond près de l’escalier est désormais libéré : « Rhinocéros » (orange) rejoint un socle à 45° devant le mur central, au centre `[−5.2, 1.322, −4.8]`. « 4.48 Psychose » (violet) complète le groupe côté entrée au centre `[19.78, 5.8, −1.4]`, au-dessus des autres affiches, entre la grille d’aération et le câble électrique. Leur hauteur d’image reste identique à celle des autres contributions.

![Rhinocéros rejoint les panneaux au sol](img/hall-corner-floor.jpg)

![4.48 Psychose complète le groupe du mur de briques](img/hall-entry-wall-upper.jpg)

Ces deux déplacements conservent les identifiants et les dimensions des œuvres ; les 27 autres placements restent strictement identiques. Le sélecteur et les boutons de visite suivent les groupes réels, tandis que les liens directs restent inchangés. Le nouveau panneau au sol rejoint automatiquement la liste des onze volumes utilisés pour l’occlusion et les reflets.

## Parcours et lecture

Le parcours suit les groupes et les îlots. Le cadrage s’adapte à la hauteur, au format et au ratio du canvas, y compris au redimensionnement de la fenêtre. Les liens directs par identifiant public, le sélecteur, les boutons précédent/suivant et la lecture à plat sont conservés.

Les transitions animées empruntent un chemin qui contourne les empreintes des panneaux sur socles et des suspensions. Un graphe de visibilité fournit des détours courts ; la caméra utilise toujours la rotation la plus courte. Les préférences de réduction des animations conservent les déplacements immédiats. La marche au clavier tient également compte des empreintes, permet de glisser le long d’un obstacle et ramène la caméra à hauteur de visiteur. La molette conserve la hauteur courante de la caméra pour avancer et reculer devant les affiches hautes ; les limites de déplacement et les collisions restent actives.

Le diagnostic de développement contrôle neuf points par affiche : bords dans le cadre et absence d’intersection avec le bâtiment, le bloc d’entrée ou les autres panneaux. Ces calculs ne s’exécutent pas dans la boucle de rendu normale.

## Fermeture de la porte

![Bloc de fermeture métallique](img/hall-entrance-metal.jpg)

La grande ouverture du fond est fermée par un bloc de 0,40 × 4,20 × 5,70 m, centré en `[−20.1, 2.3, 0]`. Son matériau utilise [PaintedMetal006 d’ambientCG](https://ambientcg.com/view?id=PaintedMetal006), sous CC0. Les UV sont projetées sur les six faces du cube avec une échelle commune de deux mètres par répétition, sans étirement du métal sur les chants.

Les cinq cartes originales sont conservées dans `res/materials/painted-metal006/`, avec leur provenance et l’empreinte de l’archive. `tools/prepare_entrance.py` produit trois cartes locales : couleur sRGB à 1024 px, normale OpenGL à 512 px, et texture de données à 512 px (R : occlusion, G : rugosité, B : métal). Les données restent linéaires ; les trois cartes totalisent environ 1,23 Mio. Le matériau utilise la sonde intérieure existante. Le bloc reçoit et projette les ombres dynamiques ; les captures HDR et l’AO architecturale existantes ne sont pas recalculées pour ce décor ajouté à l’exécution.

## Ancrage au sol

Le matériau partagé ajoute une [occlusion procédurale du sol](floor_occlusion.md) à partir des panneaux sur socles : contact estompé en puissance 2 et masquage du reflet du décor, lui-même estompé sur toute la hauteur des panneaux. La liste des uniformes provient du même accrochage que les volumes 3D.

## Reproduction et contrôle

- `./tools/rebuild.sh` régénère d’abord toute la collection normalisée, puis l’affiche collective et les cartes d’entrée ; il contrôle les assets et actualise les URL.
- `npm run test:hall-layout --prefix tools` contrôle les quotas, dimensions, dégagements, non-chevauchement des cadres muraux et chemins entre les arrêts.
- `npm run test:hall --prefix tools` contrôle le rendu WebGL, tous les cadrages sur ordinateur et mobile, les occultations, le parcours, un détour réellement animé, les six projections UV de la porte, l’éclairage GPU et les modes de repli.
- `npm run survey:hall --prefix tools -- /tmp/hall-survey` produit des captures et les intersections géométriques. Le helper injecte ses commandes de caméra uniquement dans le navigateur de contrôle, sans ajouter de commandes de déplacement arbitraire au site publié.
- `.venv/bin/python -m unittest discover -s tools -p 'test_entrance_assets.py'` contrôle les fichiers, empreintes et canaux des textures.

Pour Chrome installé, définir `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Les fichiers publiés restent exclusivement sous `docs/`. La maquette est locale, sans commit ni publication automatique.
