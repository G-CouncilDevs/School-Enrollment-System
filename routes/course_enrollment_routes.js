import express from "express";
import {
    addCourse,
    getCourseEnrollments,
    getCourseEnrollment,
    dropCourse,
} from "../handlers/course_enrollment_handler.js";

const router = express.Router();

router.post("/", addCourse);
router.get("/", getCourseEnrollments);
router.get("/:id", getCourseEnrollment);
router.delete("/:id", dropCourse);

export default router;
