import express from "express";
import {
    createCourseRecord,
    getCourseRecords,
    getCourseRecord,
    updateCourseRecord,
    deleteCourseRecord,
} from "../handlers/course_record_handler.js";

const router = express.Router();

router.post("/", createCourseRecord);
router.get("/", getCourseRecords);
router.get("/:id", getCourseRecord);
router.put("/:id", updateCourseRecord);
router.delete("/:id", deleteCourseRecord);

export default router;
