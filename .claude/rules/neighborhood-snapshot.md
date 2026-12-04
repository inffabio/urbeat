---
paths:
  - "backend/scripts/import/**"
---

# Snapshot de bairros

Preserve o contrato de `backend/scripts/import/neighborhood_snapshot.py`: pares Latitude/Longitude vazios indicam bairros pendentes; pares unilaterais ou inválidos são rejeitados. O restore usa `COALESCE` para que campos vazios no snapshot não sobrescrevam coordenadas existentes.
