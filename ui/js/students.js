import { deleteJson, fetchAll, postJson, putJson, requestJson } from "./api.js";
import { loadAllCourses } from "./courses.js";
import { PAGE_SIZE, state } from "./state.js";
import {
  escapeHtml,
  courseEntryMatchesId,
  getFormPayload,
  renderPagination,
  setLoading,
  showToast,
} from "./ui.js";

export function renderStudents() {
  const list = document.querySelector("#student-list");
  if (!list) return;

  const students = state.students;

  list.innerHTML = students.length
    ? students
        .map(
          (student) => {
            const fullName = [student.first_name, student.middle_name, student.last_name]
              .filter(Boolean)
              .join(" ");

            return `
              <li>
                <div>
                  <strong>${escapeHtml(fullName)}</strong>
                  <span class="sub">ID: ${escapeHtml(student._id)}</span>
                </div>
                <button type="button" class="btn light small" data-student-edit="${escapeHtml(student._id)}">Edit</button>
              </li>
            `;
          },
        )
        .join("")
    : '<li class="empty">No students found.</li>';

  const count = document.querySelector("#student-count");
  if (count) count.textContent = `${students.length} student${students.length === 1 ? "" : "s"} shown`;
}

export function openStudentDialog(student) {
  const dialog = document.querySelector("#student-dialog");
  const form = document.querySelector("#student-form");
  if (!dialog || !form) return;

  state.selectedStudent = student;
  form.elements.student_id.value = student._id;
  form.elements.first_name.value = student.first_name || "";
  form.elements.middle_name.value = student.middle_name || "";
  form.elements.last_name.value = student.last_name || "";
  form.elements.sex.value = student.sex || "";
  form.elements.birth_date.value = student.birth_date
    ? String(student.birth_date).slice(0, 10)
    : "";
  form.elements.street.value = student.address?.street || "";
  form.elements.barangay.value = student.address?.barangay || "";
  form.elements.city.value = student.address?.city || "";
  form.elements.province.value = student.address?.province || "";
  courseRecords = [];
  document.querySelector("#record-list").innerHTML = "";
  document.querySelector("#record-course").innerHTML = "";
  dialog.showModal();
  loadCourseRecords().catch((error) => showToast(error.message, true));
}

// Course records of the student in the open dialog.
let courseRecords = [];

// Show the selected student's course records. Passed courses satisfy prerequisites.
async function loadCourseRecords() {
  const student = state.selectedStudent;
  if (state.allCourses.length === 0) await loadAllCourses();
  const records = await fetchAll(`/course-records?student=${student._id}`, "records");
  if (state.selectedStudent !== student) return;
  courseRecords = records;

  document.querySelector("#record-list").innerHTML = records.length
    ? records
        .map((record) => {
          const course = state.allCourses.find((c) => String(c._id) === String(record.course));
          const name = course ? `${course.code} · ${course.name}` : record.course;
          return `
            <li>
              <div>
                <strong>${escapeHtml(name)}</strong>
                <span class="sub">${escapeHtml(record.status.replace("_", " "))}</span>
              </div>
              <button type="button" class="btn light small danger-text" data-record-delete="${escapeHtml(record._id)}">Remove</button>
            </li>
          `;
        })
        .join("")
    : '<li class="empty">No course records yet.</li>';

  const passed = new Set(
    records.filter((record) => record.status === "passed").map((record) => String(record.course)),
  );
  document.querySelector("#record-course").innerHTML =
    '<option value="">Select a course…</option>' +
    state.allCourses
      .filter((course) => !passed.has(String(course._id)))
      .map((course) => `<option value="${escapeHtml(course._id)}">${escapeHtml(course.code)} · ${escapeHtml(course.name)}</option>`)
      .join("");
}

export async function addPassedCourse() {
  const course = document.querySelector("#record-course")?.value;
  if (!course || !state.selectedStudent) return;
  try {
    // Only one record without a semester is allowed per course, so update it if there is one.
    const existing = courseRecords.find(
      (record) => !record.semester && String(record.course) === course,
    );
    if (existing) {
      // The old grade belonged to the failed or unfinished attempt.
      await putJson(`/course-records/${existing._id}`, { status: "passed", grade: null });
    } else {
      await postJson("/course-records", { student: state.selectedStudent._id, course, status: "passed" });
    }
    await loadCourseRecords();
    showToast("Course marked as passed.");
  } catch (error) {
    showToast(error.message, true);
  }
}

export async function deleteCourseRecord(id) {
  if (!window.confirm("Remove this course record?")) return;
  try {
    await deleteJson(`/course-records/${id}`);
    await loadCourseRecords();
    showToast("Course record removed.");
  } catch (error) {
    showToast(error.message, true);
  }
}

// Identifies the newest request, so a slower, older response can't overwrite it.
let latestStudentRequest = 0;

export async function loadStudents(handleLoadError) {
  const input = document.querySelector("#student-search");
  const programSelect = document.querySelector("#student-program");
  const search = input?.value.trim() || "";
  const programId = programSelect?.value || "";
  const semesterId = state.selectedSemester?._id || "";

  const params = new URLSearchParams({
    page: String(state.studentPage),
    limit: String(PAGE_SIZE),
  });
  if (search) params.set("search", search);
  if (programId) params.set("program", programId);
  // A search covers every registered student, including those not enrolled this term.
  if (semesterId && !search) params.set("semester", semesterId);

  setLoading("#student-list", "Loading students…");
  const requestId = ++latestStudentRequest;
  const response = await requestJson(`/students?${params}`);
  if (requestId !== latestStudentRequest) return;
  state.students = response.students || [];
  state.studentTotal = response.total || 0;
  renderStudents();
  renderPagination("#student-pagination", state.studentPage, state.studentTotal, (page) => {
    state.studentPage = page;
    loadStudents(handleLoadError).catch(handleLoadError);
  });
  if (!programId && !semesterId && !search) {
    const metric = document.querySelector("#metric-students");
    if (metric) metric.textContent = state.studentTotal;
  }
}

export async function updateStudent(event, loadData) {
  event.preventDefault();
  const form = event.currentTarget;
  const student = state.selectedStudent;
  if (!student) return;

  const payload = getFormPayload(form);
  const studentChanges = {
    first_name: payload.first_name,
    middle_name: payload.middle_name,
    last_name: payload.last_name,
    sex: payload.sex || null, // optional; null clears it, "" is not a valid value
    birth_date: payload.birth_date,
    address: {
      street: payload.street,
      barangay: payload.barangay,
      city: payload.city,
      province: payload.province,
    },
  };

  try {
    await putJson(`/students/${student._id}`, studentChanges);
    form.closest("dialog").close();
    showToast("Student saved.");
    await loadData();
  } catch (error) {
    showToast(error.message, true);
  }
}

export async function deleteSelectedStudent(student, loadData) {
  if (!window.confirm(`Delete ${student.first_name} ${student.last_name}?`)) return;
  try {
    await deleteJson(`/students/${student._id}`);
    document.querySelector("#student-dialog")?.close();
    showToast("Student deleted.");
    await loadData();
  } catch (error) {
    showToast(error.message, true);
  }
}
