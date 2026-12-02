# ENTREGABLE QA — FASE 1: BACKEND (`Ploty-dev`)
**Neuro-Gamificación Ética (Dopamina, Noradrenalina y GABA), Trackers Cuantitativos (`COUNTER`), Árbol de Logros y Ranking Semanal con Ligas**

---

## 1. Resumen Ejecutivo

Se completó la implementación integral de la Fase 1 del backend en `Ploty-dev` manteniendo 100% de pureza funcional en `src/common/fp/`, sincronización con PostgreSQL 16 (`ploty-db`), seed demo idempotente, suite completa de pruebas unitarias en verde, compilación sin errores y servidor local operativo en `http://localhost:3000`.

---

## 2. Verificación Técnica y Conteo de Tests

| Verificación | Comando | Resultado |
| :--- | :--- | :--- |
| Esquema Prisma | `npx prisma db push && npx prisma generate` | **OK** (`ploty_db` sincronizada, Prisma Client v6.19.3 regenerado) |
| Seed Demo Idempotente | `npx prisma db seed` (ejecutado 2 veces consecutivas) | **OK** (12 nodos de logros en 4 ramas + 4 actividades `COUNTER` independientes para `demo@ploty.app`, sin duplicados) |
| Pruebas Unitarias | `npm test` | **13/13 suites pasadas — 173/173 tests pasados** (0 fallos) |
| Compilación TypeScript | `npm run build` | **OK** (0 errores) |
| Servidor Local + Swagger | `npm run start:dev` + `GET http://localhost:3000/api/docs` | **200 OK** |

### Desglose de suites relevantes (nuevas y ampliadas)
- `src/common/fp/neuro-gamification.fp.spec.ts`: **25/25 tests pasados** (total `src/common/fp/`: 6 suites, 102 tests).
- `src/activities/activities.service.spec.ts`: ampliada para actividades independientes, validación `COUNTER`, `updateCounterProgress` (micro-hitos, completado, reinicio recurrente, anti-IDOR) y `rollCriticalBonus`.
- `src/neuro/neuro.service.spec.ts`: nueva suite cubriendo `getStatus`, sesiones de enfoque (`start`/`complete`/`abandon`), escudo de descanso GABA, sesiones Zen con tope diario ético (3/día), árbol de logros y reclamo atómico de nodos.
- `src/gamification/gamification.service.spec.ts`: ampliada para `getLeaderboard` con `period: 'all'` y `period: 'weekly'`, ligas (`BRONZE`..`LEGEND`) y `myStanding` con rival.

---

## 3. Lista de Archivos Creados y Modificados

### Base de datos y Seed (Subagente A)
- **Modificado:** `prisma/schema.prisma`
  - Enums nuevos: `TrackingMode` (`CHECKLIST`, `COUNTER`), `FocusSessionStatus` (`ACTIVE`, `COMPLETED`, `ABANDONED`), `AchievementBranch` (`DOPAMINE`, `NORADRENALINE`, `GABA`, `MASTERY`).
  - Ampliaciones en `Activity`: `trackingMode`, `targetValue`, `currentValue`, `unit`, `stepValue`, `category`, `focusSessions`.
  - Ampliaciones en `User`: `restShields`, `lastRestShieldUsedAt`, `zenSessionsCompleted`, `focusMinutesTotal`, `focusSessions`, `achievements`.
  - Modelos nuevos: `FocusSession`, `AchievementNode`, `UserAchievement`.
- **Modificado:** `prisma/seed.ts`
  - 12 nodos del Árbol de Logros (`DOP_1..3`, `NOR_1..3`, `GAB_1..3`, `MAS_1..3`) sembrados con `upsert` por `code` y `iconName` de Iconify/Solar (sin emojis).
  - 4 actividades independientes `COUNTER` (`projectId: null`) para `demo@ploty.app` (pasos, páginas, vasos de agua, partidas competitivas).
  - Perfil `demo@ploty.app` configurado con `focusMinutesTotal: 45`, `zenSessionsCompleted: 2`, `restShields: 2` y nodos Tier 1 reclamables inmediatamente.

### Motor de Programación Funcional Pura (Subagente B)
- **Creado:** `src/common/fp/neuro-gamification.fp.ts` (100% puro, inmutable con `Object.freeze`, cero `new Date()`/`Math.random()` internos, cero imports de Prisma).
  - `evaluateCounterProgress(currentValue, delta, targetValue)`
  - `rollCriticalBonus(baseXp, baseCoins, randomRoll)`
  - `evaluateAchievementTree(nodes, metrics, claimedNodeIds)`
  - `calculateFocusSessionReward(plannedMinutes, actualMinutes, completed)`
  - `evaluateDailyQuests(todayActivityCompletions, todayFocusMinutes, todayCounterCompletions, now)`
  - `assignLeagueAndRival(entries, currentUserId)`
  - `evaluateDailyWellnessLoad(todayCompletions, todayFocusMinutes)`
  - `canActivateRestShield(restShields, lastUsedAt, now)`
- **Creado:** `src/common/fp/neuro-gamification.fp.spec.ts`
- **Modificado:** `src/common/fp/index.ts`

### Servicios, Controladores, DTOs y Tests (Subagente C)
- **Modificado:** `src/app.module.ts` (registro de `NeuroModule`).
- **Modificado:** `src/activities/dto/create-activity.dto.ts` y `src/activities/dto/update-activity.dto.ts`.
- **Creado:** `src/activities/dto/update-progress.dto.ts`.
- **Modificado:** `src/activities/activities.controller.ts`, `src/activities/activities.service.ts`, `src/activities/activities.service.spec.ts`.
- **Creado:** Módulo `src/neuro/`:
  - `src/neuro/neuro.module.ts`
  - `src/neuro/neuro.controller.ts`
  - `src/neuro/neuro.service.ts`
  - `src/neuro/neuro.service.spec.ts`
  - `src/neuro/dto/start-focus.dto.ts`
  - `src/neuro/dto/complete-focus.dto.ts`
- **Modificado:** `src/gamification/gamification.controller.ts`, `src/gamification/gamification.service.ts`, `src/gamification/gamification.service.spec.ts`.

---

## 4. Resumen de Endpoints Listos para Fase 2 (Frontend)

Todos los endpoints están protegidos con `JwtAuthGuard` y documentados en Swagger (`http://localhost:3000/api/docs`).

### Actividades Cuantitativas y Dopamina (`/activities`)
| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `POST` | `/activities` | Soporta actividades independientes (`projectId` opcional) y modo `COUNTER` (`trackingMode`, `targetValue`, `unit`, `stepValue`, `category`). |
| `PATCH` | `/activities/:id` | Actualiza campos cuantitativos y metadatos de la actividad. |
| `PATCH` | `/activities/:id/progress` | Recibe `{ delta }`, evalúa micro-hitos (`25%`, `50%`, `75%` -> `+5 XP` c/u) y autocompleta al llegar al `targetValue` (reiniciando a `0` si es `RECURRING`). |
| `POST` | `/activities/:id/complete` | Integra *Critical Success* (15% probabilidad, `+30% XP` y bono de monedas), devolviendo `isCriticalBonus`, `criticalBonusXp` y `criticalBonusCoins`. |

### Neuro-Gamificación Ética y Árbol de Logros (`/neuro`)
| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/neuro/status` | Devuelve `wellness` (carga cognitiva GABA + `restShields`, `zenSessionsCompleted`, `focusMinutesTotal`), `dailyQuests` (3 misiones con `secondsUntilReset` UTC) y `activeFocusSession`. |
| `POST` | `/neuro/focus/start` | Inicia una sesión de enfoque (`plannedMinutes`: `5..90`, `activityId?` opcional) abandonando sesiones activas previas colgadas. |
| `POST` | `/neuro/focus/:id/complete` | Completa la sesión, calcula recompensa Noradrenalina (exige `>= 80%` del tiempo planificado, `+20%` bono) y actualiza `focusMinutesTotal`, XP, monedas y nivel en transacción atómica. |
| `POST` | `/neuro/focus/:id/abandon` | Marca la sesión activa como `ABANDONED` sin penalización ni XP. |
| `POST` | `/neuro/gaba/rest-shield` | Activa un Escudo de Calma (máximo 1 por día UTC) que protege la racha diaria sin castigo por descanso. |
| `POST` | `/neuro/gaba/zen-complete` | Registra una sesión de respiración Zen y otorga `+15 XP` serenos (tope ético anti-granjeo de 3 premiaciones por día UTC). |
| `GET` | `/neuro/achievements/tree` | Devuelve el árbol completo de 12 nodos (4 ramas × 3 tiers) evaluados contra las métricas reales del usuario (`currentValue`, `progressPercent`, `isUnlocked`, `isClaimed`, `parentClaimed`, `canClaim`). |
| `POST` | `/neuro/achievements/:nodeId/claim` | Reclama atómicamente un nodo desbloqueado con padre reclamado, creando `UserAchievement` y sumando `xpReward` + `coinReward` + recálculo de nivel. |

### Ranking Competitivo con Ligas (`/gamification`)
| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/gamification/leaderboard?period=all\|weekly&projectId=<uuid>` | Agrega XP total o semanal (últimos 7 días desde `ActivityLog`), asigna liga (`LEGEND`, `DIAMOND`, `GOLD`, `SILVER`, `BRONZE`), `rank`, `isTopThree` y calcula `myStanding` (`xpToNextRank` y `rivalUsername`). |
