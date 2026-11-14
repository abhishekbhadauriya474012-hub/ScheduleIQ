import { pool } from "../../db/pool";
import { SavedScenario, SimulationOverrides, SimulationResult } from "./types";

export async function listScenarios(
  projectId: string,
  companyId: string,
): Promise<SavedScenario[]> {
  const { rows } = await pool.query(
    `SELECT id, project_id, company_id, base_upload_id, name, description,
            overrides, simulation_result, created_by, created_at, updated_at
     FROM schedule_scenarios
     WHERE project_id = $1 AND company_id = $2
     ORDER BY created_at DESC`,
    [projectId, companyId],
  );

  return rows.map((r) => ({
    id: r.id,
    project_id: r.project_id,
    company_id: r.company_id,
    base_upload_id: r.base_upload_id,
    name: r.name,
    description: r.description,
    overrides: r.overrides as SimulationOverrides,
    simulation_result: r.simulation_result as SimulationResult,
    created_by: r.created_by,
    created_at: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
    updated_at: r.updated_at.toISOString ? r.updated_at.toISOString() : String(r.updated_at),
  }));
}

export async function getScenario(
  scenarioId: string,
  projectId: string,
  companyId: string,
): Promise<SavedScenario | null> {
  const { rows } = await pool.query(
    `SELECT id, project_id, company_id, base_upload_id, name, description,
            overrides, simulation_result, created_by, created_at, updated_at
     FROM schedule_scenarios
     WHERE id = $1 AND project_id = $2 AND company_id = $3`,
    [scenarioId, projectId, companyId],
  );

  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    id: r.id,
    project_id: r.project_id,
    company_id: r.company_id,
    base_upload_id: r.base_upload_id,
    name: r.name,
    description: r.description,
    overrides: r.overrides as SimulationOverrides,
    simulation_result: r.simulation_result as SimulationResult,
    created_by: r.created_by,
    created_at: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
    updated_at: r.updated_at.toISOString ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

export async function createScenario(params: {
  projectId: string;
  companyId: string;
  baseUploadId: string;
  name: string;
  description?: string | null;
  overrides: SimulationOverrides;
  simulationResult: SimulationResult;
  createdBy?: string | null;
}): Promise<SavedScenario> {
  const {
    projectId,
    companyId,
    baseUploadId,
    name,
    description = null,
    overrides,
    simulationResult,
    createdBy = null,
  } = params;

  const { rows } = await pool.query(
    `INSERT INTO schedule_scenarios (
       project_id, company_id, base_upload_id, name, description,
       overrides, simulation_result, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, project_id, company_id, base_upload_id, name, description,
               overrides, simulation_result, created_by, created_at, updated_at`,
    [
      projectId,
      companyId,
      baseUploadId,
      name,
      description,
      JSON.stringify(overrides),
      JSON.stringify(simulationResult),
      createdBy,
    ],
  );

  const r = rows[0];
  return {
    id: r.id,
    project_id: r.project_id,
    company_id: r.company_id,
    base_upload_id: r.base_upload_id,
    name: r.name,
    description: r.description,
    overrides: r.overrides as SimulationOverrides,
    simulation_result: r.simulation_result as SimulationResult,
    created_by: r.created_by,
    created_at: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
    updated_at: r.updated_at.toISOString ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

export async function deleteScenario(
  scenarioId: string,
  projectId: string,
  companyId: string,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `DELETE FROM schedule_scenarios
     WHERE id = $1 AND project_id = $2 AND company_id = $3`,
    [scenarioId, projectId, companyId],
  );
  return (rowCount ?? 0) > 0;
}
