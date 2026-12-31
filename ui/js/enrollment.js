import { enrollmentState } from "./enrollment-state.js";
import { fetchAll } from "./api.js";
import {
  renderPrograms,
  renderAcademicYears,
  renderBlocks,
  getBlockYearLevel,
} from "./enrollment-render.js";
import { loadEnrollments, bindEnrollmentEvents, showLoadError } from "./enrollment-form.js";

export { getBlockYearLevel };

// Load programs, semesters, blocks, and courses into shared enrollment state.
async function loadReferenceData() {
  const [programs, semesters, blocks, courses] = await Promise.all([
    fetchAll("/programs", "programs"),
    fetchAll("/semesters", "semesters"),
    fetchAll("/blocks", "blocks"),
    fetchAll("/courses", "courses"),
  ]);

  enrollmentState.programs = programs;
  enrollmentState.semesters = semesters;
  enrollmentState.blocks = blocks;
  enrollmentState.courses = courses;
}

// Initialize enrollment data, controls, and event handlers.
export async function initializeEnrollment() {
  bindEnrollmentEvents();
  try {
    await loadReferenceData();
    renderPrograms();
    renderAcademicYears();
    renderBlocks();
    await loadEnrollments();
  } catch (error) {
    showLoadError(error);
  }
  return enrollmentState;
}
