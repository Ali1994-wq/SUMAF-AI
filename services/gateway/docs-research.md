# SUMAF research and source metadata

The authenticated Gateway research adapter supports five modes:

- `general`: bounded public-web results.
- `scientific`: Crossref scholarly metadata, DOI links, publisher, authors and publication dates when supplied by Crossref.
- `news`: Bing RSS results with per-item publication dates and feed update timestamps when supplied. Publication and feed-update dates are distinct fields.
- `historical`: public-web search biased toward historical sources, chronologies and primary-source material. Returned sources must be compared; search ranking is not proof of authenticity.
- `geographic`: OpenStreetMap Nominatim place results with coordinates, category and map URLs.

All returned links are restricted to HTTPS. Missing dates are omitted, not fabricated. Crossref, Bing RSS and Nominatim are public upstream services; availability, completeness and licensing remain subject to each provider. Nominatim usage must respect its public usage policy. Search excerpts are discovery aids, not independently verified evidence.
