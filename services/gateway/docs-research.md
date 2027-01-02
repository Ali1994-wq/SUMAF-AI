# SUMAF research and source metadata

The authenticated Gateway research adapter supports five modes:

- `general`: bounded public-web results.
- `scientific`: Crossref scholarly metadata, DOI links, publisher, authors and publication dates when supplied by Crossref.
- `news`: DuckDuckGo search results with publisher-page metadata extraction. `published_at` and `updated_at` are returned only when the publisher exposes structured or meta date fields; missing dates are omitted rather than inferred from search ranking.
- `historical`: public-web search biased toward historical sources, chronologies and primary-source material. Returned sources must be compared; search ranking is not proof of authenticity.
- `geographic`: OpenStreetMap Nominatim place results with coordinates, category and map URLs.

All returned links are restricted to HTTPS. Missing dates are omitted, not fabricated. Crossref, DuckDuckGo and Nominatim are public upstream services; availability and completeness remain subject to each provider. Nominatim usage must respect its public usage policy. Search excerpts are discovery aids, not independently verified evidence.
