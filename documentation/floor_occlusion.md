# Occlusion procédurale du sol

Le matériau PBR de la halle ajoute deux effets à partir des dix panneaux posés au sol : une ombre de contact autour du socle et une atténuation des reflets du décor dans les directions occultées par les panneaux. Le masque du sol repose sur la hauteur et la normale géométrique en coordonnées monde. Le matériau et les textures restent partagés entre les cinq parties de l’architecture ; aucun découpage du mesh ou passage par Blender n’est nécessaire.

## Données et réglages

`setGarageFloorPanels()` reçoit les placements de `hall-layout.js` et les dimensions de `panelFrame`. Il ne retient que `kind === 'floor'` et prépare :

```glsl
uniform vec3 garageFloorPanels[GARAGE_FLOOR_PANEL_COUNT]; // X, Z, angle autour de Y
uniform vec3 garageFloorPanelSizes[GARAGE_FLOOR_PANEL_COUNT]; // demi-largeur, demi-épaisseur, hauteur
uniform vec2 garageFloorPanelRotations[GARAGE_FLOOR_PANEL_COUNT]; // cos et sin précalculés
```

Les tailles correspondent au volume réel, cadre et prolongement de 15 cm compris. Le nombre de panneaux est une constante de compilation ; changer le nombre déclenche une recompilation, déplacer un panneau conserve le programme et actualise les uniformes via le setter. Les sinus et cosinus sont calculés une seule fois côté CPU. Les matériaux sans liste de panneaux compilent une variante neutre sans boucle d’occlusion.

Les paramètres sont accessibles dans `material.userData.probeUniforms` :

| Uniforme | Défaut | Effet |
| --- | ---: | --- |
| `garageFloorContactRadius` | 0,28 m | Étendue de la zone de contact |
| `garageFloorContactStrength` | 0,42 | Intensité maximale de l’AO locale |
| `garageFloorContactFalloff` | 2 | Exposant du fondu avec la distance |
| `garageFloorReflectionStrength` | 0,9 | Intensité maximale du masquage spéculaire |
| `garageFloorReflectionSoftness` | 0,12 | Adoucissement selon distance et rugosité |
| `garageFloorReflectionHeightFade` | 1 | Fondu vertical complet ; 0 le désactive |

## Contact

Le fragment est transformé dans le repère horizontal de chaque panneau. La distance signée à son empreinte rectangulaire donne la proximité du socle ; une exclusion circulaire évite le calcul détaillé pour les panneaux éloignés. L’intensité se calcule ainsi :

```glsl
contact = pow(1.0 - smoothstep(0.0, radius, max(0.0, distance)), 2.0);
```

La puissance conserve la densité au contact et accélère la disparition de l’ombre. Au milieu du rayon, le facteur d’éclairage est 0,895 avec cet exposant, contre 0,79 sans lui ; sur le bord du socle il reste à 0,58. L’AO architecturale existante est conservée. L’effet agit sur l’éclairage indirect diffus et son occultation spéculaire, sans modifier l’éclairage direct ni les shadow maps.

## Reflets

Le rayon réfléchi en coordonnées monde est testé **avant** la correction de parallaxe de la cubemap. Il est projeté sur les faces verticales proches des volumes orientés : les rectangles finis bornent largeur, épaisseur et hauteur. Une distance signée adoucit leurs bords selon la rugosité et la distance parcourue. Les rayons parallèles, partant dans le sens opposé ou passant au-dessus d’un panneau restent neutres.

Le masquage est aussi pondéré par la hauteur du point rencontré :

```glsl
heightWeight = 1.0 - smoothstep(0.0, panelHeight, hitHeight);
```

Il est dense au pied du panneau, réduit de moitié à mi-hauteur et nul au sommet. Ce réglage artistique évite une silhouette trop présente dans le reflet. La méthode approxime le masquage du lobe PMREM ; les images colorées des affiches ne sont pas ajoutées à la cubemap.

## Comparaison visuelle

Sans les deux effets :

![Sol sans occlusion procédurale](img/hall-floor-occlusion-before.jpg)

Avec l’ombre de contact en puissance 2 et le fondu vertical des reflets :

![Sol avec occlusion procédurale](img/hall-floor-occlusion-after.jpg)

## Validation

`npm run test:hall --prefix tools` inclut les contrôles GPU de `tools/check_floor_occlusion.mjs` : 80 cas numériques, rotations 0°/±45°/90°, empreintes et rayons vérifiés avec une référence CPU indépendante, volumes finis, listes vides, adoucissement de la rugosité, puissance de contact et trois hauteurs de fondu. Un rendu PBR contrôlé vérifie également l’ordre avant correction de parallaxe, l’atténuation de l’éclairage indirect et la neutralité sur les murs, les surfaces surélevées et l’éclairage direct. Les valeurs sont lues dans une cible flottante, sans tone mapping.

`npm run survey:hall --prefix tools -- /tmp/floor-effects --floor-effects` produit les vues avant/après, sur ordinateur et petit viewport. Il relève aussi des temps de rendu synchronisés par lecture de pixel, avec le nom du pilote. Le contrôle automatisé utilise SwiftShader, un rendu logiciel ; ces temps incluent le coût de synchronisation et ne permettent pas de conclure sur les performances d’un téléphone physique. Aucune mesure de FPS mobile matériel n’a été réalisée.
