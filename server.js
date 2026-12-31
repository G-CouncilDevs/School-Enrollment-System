import { connectToMongoDB, disconnectFromMongoDB } from "./DB.js";
import express from "express";
import session from "express-session";
import studentRoutes from "./routes/student_routes.js";
import enrollmentRoutes from "./routes/enrollment_routes.js";
import courseRoutes from "./routes/course_routes.js";
import employeeRoutes from "./routes/employee_routes.js";
import programRoutes from "./routes/program_routes.js";
import semesterRoutes from "./routes/semester_routes.js";
import blockRoutes from "./routes/block_routes.js";
import courseRecordRoutes from "./routes/course_record_routes.js";
import courseEnrollmentRoutes from "./routes/course_enrollment_routes.js";
import authRoutes from "./routes/auth_routes.js";
import { requireAuth } from "./middleware/auth_middleware.js";
import { errorHandler } from "./middleware/error_middleware.js";

const app = express();
app.use(express.json());
// Express leaves req.body undefined when a request has no JSON body.
app.use((req, res, next) => {
  req.body ??= {};
  next();
});

if (!process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET is required");
}

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
    },
  }),
);

app.get(["/", "/index.html", "/enrollment.html"], (req, res, next) => {
  if (!req.session.employeeId) {
    return res.redirect("/login.html");
  }

  next();
});

app.use(express.static("ui"));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api", requireAuth);
app.use("/api/students", studentRoutes);
app.use("/api/enrollments", enrollmentRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/employees", employeeRoutes);
app.use("/api/programs", programRoutes);
app.use("/api/semesters", semesterRoutes);
app.use("/api/blocks", blockRoutes);
app.use("/api/course-records", courseRecordRoutes);
app.use("/api/course-enrollments", courseEnrollmentRoutes);

app.use(errorHandler);

const PORT = process.env.PORT || 3000;

async function start() {
  if (!(await connectToMongoDB())) {
    throw new Error("Could not connect to MongoDB");
  }
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
}

start().catch((err) => {
  console.error("Failed to Start:", err);
  process.exit(1);
});
