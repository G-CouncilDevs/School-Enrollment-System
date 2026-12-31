const API_BASE_URL = "/api";

export async function requestJson(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  // A 401 from the login form means wrong credentials, not an expired session.
  if (response.status === 401 && path !== "/auth/login") {
    window.location.href = "/login.html";
    throw new Error("Session expired");
  }

  const responseText = await response.text();
  let responseBody = null;

  if (responseText) {
    try {
      responseBody = JSON.parse(responseText);
    } catch {
      throw new Error(`Server returned invalid JSON (${response.status})`);
    }
  }

  if (!response.ok) {
    throw new Error(
      responseBody?.error || `Request failed with status ${response.status}`,
    );
  }

  return responseBody;
}

// Fetch every page of a list endpoint; the API returns at most 100 items per page.
export async function fetchAll(path, key) {
  const all = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 1; ; page += 1) {
    const response = await requestJson(`${path}${separator}page=${page}&limit=100`);
    const list = response[key] || [];
    all.push(...list);
    if (list.length === 0 || all.length >= response.total) return all;
  }
}

export function postJson(path, payload) {
  return requestJson(path, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function putJson(path, payload) {
  return requestJson(path, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function deleteJson(path) {
  return requestJson(path, { method: "DELETE" });
}

export function postEnrollment(enrollment) {
  return postJson("/enrollments", enrollment);
}

/**
 * GET request with optional query params object.
 * Filters out undefined/null/"" values automatically.
 * Example: getJson("/students", { search: "ana", page: 2 })
 */
export function getJson(path, params = {}) {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
    const qs = new URLSearchParams(entries).toString();
    return requestJson(qs ? `${path}?${qs}` : path);
}
