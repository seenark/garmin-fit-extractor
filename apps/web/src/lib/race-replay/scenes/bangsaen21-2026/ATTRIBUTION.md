# Data in the Bangsaen21 2026 scene

All of it is open data about the place. None of it comes from a runner. The landmark models (`*.ts`) were made by hand from looking at photos; no photo is stored here.

| File | Source | Licence | Derived |
| --- | --- | --- | --- |
| `trees.json` | Canopy height: Meta and World Resources Institute (2026), CHMv2, imagery © 2016 Vantor | CC BY 4.0 | One row per tree near the course: longitude, latitude, height, crown radius. Trees on the road itself were removed. |
| `buildings.json` (outlines) | © OpenStreetMap contributors; Overture Maps Foundation, with Google Open Buildings and Microsoft | ODbL | Outlines near the course, simplified and rounded. |
| `buildings.json` (heights) | Google Open Buildings 2.5D Temporal (2023) | CC BY 4.0 | One estimated height per outline; buildings under 2 m were dropped. |
| `landmarks.geojson` | © OpenStreetMap contributors (openstreetmap.org/copyright) | ODbL | Named places near the course as points, with their kind. |
| `satellite.jpg` | Copernicus Sentinel-2, 21 November 2026. Contains modified Copernicus Sentinel data 2026 | Copernicus Sentinel data terms (free use with this notice) | A crop of the area in true colour. |
| `terrain.pmtiles` | Mapterhorn (© Mapterhorn), produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | Copernicus DEM GLO-30 licence | Elevation tiles (Terrarium encoding) cut to the area of the course. |

The plans the shrine, the flag poles and the lawns are modelled on also come from OpenStreetMap (ODbL).

Notice required by the Copernicus DEM licence: the organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.
