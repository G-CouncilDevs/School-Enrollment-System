import mongoose from "mongoose";
import { isId } from "../utils/validate.js";
import { parsePage } from "../utils/pagination.js";
import { filterEligibleCourses } from "../helper/eligibility_helper.js";
import Enrollment from "../models/enrollment_model.js";
import Student from "../models/student_model.js";
import Employee from "../models/employee_model.js";
import Program from "../models/program_model.js";
import Semester from "../models/semester_model.js";
import Block from "../models/block_model.js";
import Course from "../models/course_model.js";
import CourseEnrollment from "../models/course_enrollment_model.js";
import { claimSeat } from "../helper/seat_helper.js";
import { nextStudentID } from "../models/studentID_generator.js";
import { getBlockYearLevel } from "../helper/year_helper.js";


//POST
// Creates the enrollment and enrolls the student in every course of the block that
// they qualify for, in one transaction (needs a replica set; MongoDB Atlas has one).
//
// A course in the block is skipped, and reported back, when:
//   not_open              the course isn't offered (or is switched off) this semester
//   already_passed        the student has already passed it
//   missing_prerequisites a prerequisite hasn't been passed
//   no_section            an extra course that no section teaches this semester
//   no_seat               the course is full
// The student can add a missing prerequisite afterwards with POST /course-enrollments.
export async function createEnrollment(req, res, next) {
    const session = await mongoose.startSession()
    try{
        const approvedBy = req.session?.employeeId
        const newStudent = req.body.student === undefined
        let student = newStudent ? null : Number(req.body.student)
        let studentData

        if (newStudent) {
            studentData = {
                first_name: req.body.first_name,
                middle_name: req.body.middle_name,
                last_name: req.body.last_name,
                sex: req.body.sex,
                birth_date: req.body.birth_date,
                address: req.body.address,
            }
        }

        if (!Number.isInteger(student) || student <= 0) {
            if (!newStudent) {
                return res.status(400).json({error: "student must be a student id number"})
            }
        }
        if (!isId(approvedBy)) {
            return res.status(401).json({error: "Authentication required"})
        }
        for (const field of ["program", "semester", "block"]) {
            if (!isId(req.body[field])) {
                return res.status(400).json({error: `Invalid ${field} id`})
            }
        }
        if (req.body.courses !== undefined) {
            if (!Array.isArray(req.body.courses) || req.body.courses.length === 0) {
                return res.status(400).json({error: "Select at least one course"})
            }
            if (req.body.courses.some((courseId) => !isId(courseId))) {
                return res.status(400).json({error: "Invalid course id"})
            }
        }
 
        const [studentExists, employeeExists, programExists, semester, block] = await Promise.all([
            newStudent ? false : Student.exists({ _id: student }),
            Employee.exists({ _id: approvedBy }),
            Program.exists({ _id: req.body.program }),
            Semester.findById(req.body.semester),
            Block.findById(req.body.block)
        ])
        if (!newStudent && !studentExists) return res.status(400).json({error: "Student does not exist"})
        if (!employeeExists) return res.status(400).json({error: "Approving employee does not exist"})
        if (!programExists)  return res.status(400).json({error: "Program does not exist"})
        if (!semester)       return res.status(400).json({error: "Semester does not exist"})
        if (!block)          return res.status(400).json({error: "Block does not exist"})
        if (String(block.semester) !== String(semester._id)) {
            return res.status(400).json({error: "That block is not in this semester"})
        }
        if (block.program && String(block.program) !== String(req.body.program)) {
            return res.status(400).json({error: `Section ${block.section_name} belongs to a different program`})
        }

        const standingYear = newStudent ? 1 : Number(req.body.standing_year)
        if (!newStudent && (!Number.isInteger(standingYear) || standingYear < 1 || standingYear > 4)) {
            return res.status(400).json({error: "standing_year must be a number between 1 and 4"})
        }

        const blockYear = block.year_level || getBlockYearLevel(block.section_name)
        if (blockYear && standingYear && blockYear !== standingYear) {
            return res.status(400).json({
                error: `Cannot enroll a Year ${standingYear} student into a Year ${blockYear} section (${block.section_name})`
            })
        }
 
        // Work out which courses the student can take
        const blockCourseIds = new Set(block.courses.map(({ course }) => String(course)))
        const selectedCourseIds = Array.isArray(req.body.courses)
            ? [...new Set(req.body.courses.map(String))]
            : [...blockCourseIds]

        if (selectedCourseIds.length === 0) {
            return res.status(400).json({error: "Select at least one course"})
        }

        const offeringCourseIds = new Set(semester.offerings.map(o => String(o.course)))
        if (selectedCourseIds.some((courseId) => !offeringCourseIds.has(courseId))) {
            return res.status(400).json({error: "Selected course is not offered in this semester"})
        }

        const courses = await Course.find({ _id: { $in: selectedCourseIds } })
            .populate({ path: "prerequisites", select: "code name" })
        const offerings = new Map(semester.offerings.map(o => [String(o.course), o]))

        const { eligible, skipped } = await filterEligibleCourses(
            courses,
            newStudent ? null : student,
            offerings
        )
 
        // An extra course is taken in the section that teaches it, not in the student's own block
        const otherBlocks = await Block.find({
            semester: semester._id,
            "courses.course": { $in: selectedCourseIds.filter(id => !blockCourseIds.has(id)) }
        }).sort({ section_name: 1, _id: 1 })
        const findBlock = (courseId) => blockCourseIds.has(String(courseId))
            ? block
            : otherBlocks.find(b => b.courses.some(c => String(c.course) === String(courseId)))

        const available = eligible.filter(({ course }) => findBlock(course._id))
        for (const { course } of eligible) {
            if (!findBlock(course._id)) {
                skipped.push({ course: course._id, code: course.code, name: course.name, reason: "no_section" })
            }
        }

        // Assigned only once the request is valid, so rejected requests don't use up ids
        if (newStudent) studentData._id = await nextStudentID()

        // Create the enrollment and claim a seat for each eligible course, all or nothing
        let result = null
        await session.withTransaction(async () => {
            if (newStudent) {
                const [createdStudent] = await Student.create([studentData], { session })
                student = createdStudent._id
            }

            const [created] = await Enrollment.create([{
                student,
                approved_by:   approvedBy,
                program:       req.body.program,
                semester:      req.body.semester,
                block:         req.body.block,
                standing_year: newStudent ? 1 : req.body.standing_year
            }], { session })

            await Block.updateOne({ _id: block._id }, { $addToSet: { students: student } }, { session })

            const enrolled = []
            const noSeat = []
            for (const { course, capacity } of available) {
                const info = { course: course._id, code: course.code, name: course.name }
                const record = await claimSeat({
                    enrollment: created,
                    courseId:   course._id,
                    blockId:    findBlock(course._id)._id,
                    source:     blockCourseIds.has(String(course._id)) ? "block" : "prerequisite",
                    capacity,
                    session
                })
                if (record) enrolled.push(info)
                else noSeat.push({ ...info, reason: "no_seat" })
            }
 
            // Throwing rolls everything back, so no enrollment is left without courses
            if (enrolled.length === 0) {
                const reasons = [...skipped, ...noSeat].map(c => `${c.code} (${c.reason.replaceAll("_", " ")})`)
                throw Object.assign(new Error(`Not enrolled, no course is available: ${reasons.join(", ")}`), { status: 409 })
            }

            result = { created, enrolled, noSeat }
        })
 
        res.status(201).json({
            enrollment: result.created,
            enrolled:   result.enrolled,
            skipped:    [...skipped, ...result.noSeat]
        })
    }
    catch(err){
        if (err.code === 11000) {
            if (err.keyPattern?._id) {
                return res.status(409).json({error: "That student ID is already taken. Please try again."})
            }
            return res.status(409).json({error: "This student is already enrolled for this semester"})
        }
        next(err)
    }
    finally{
        await session.endSession()
    }
}

//GET
export async function getEnrollments(req, res, next) {
    try{
        const filter = {}
 
        if (req.query.student !== undefined) {
            const student = Number(req.query.student)
            if (!Number.isInteger(student)) {
                return res.status(400).json({error: "student must be a number"})
            }
            filter.student = student
        }
 
        for (const field of ["semester", "program", "block", "approved_by"]) {
            if (req.query[field] !== undefined) {
                if (!isId(req.query[field])) {
                    return res.status(400).json({error: `Invalid ${field} id`})
                }
                filter[field] = req.query[field]
            }
        }
 
        const { page, limit } = parsePage(req.query)
 
        const [enrollments, total] = await Promise.all([
            Enrollment.find(filter)
                .populate({ path: "student", select: "first_name middle_name last_name" })
                .populate({ path: "program", select: "name major" })
                .populate({ path: "semester", select: "semester_term academic_year" })
                .populate({ path: "block", select: "section_name" })
                .sort({ _id: -1 })                
                .skip((page - 1) * limit)
                .limit(limit),
            Enrollment.countDocuments(filter)
        ])

        const courses = await CourseEnrollment.find({
            enrollment: { $in: enrollments.map((enrollment) => enrollment._id) },
        })
            .select("enrollment course")
            .populate({ path: "course", select: "code name" })

        const coursesByEnrollment = new Map()
        for (const courseEnrollment of courses) {
            const key = String(courseEnrollment.enrollment)
            const list = coursesByEnrollment.get(key) || []
            if (courseEnrollment.course) list.push(courseEnrollment.course)
            coursesByEnrollment.set(key, list)
        }

        res.status(200).json({
            page,
            limit,
            total,
            enrollments: enrollments.map((enrollment) => ({
                ...enrollment.toObject(),
                courses: coursesByEnrollment.get(String(enrollment._id)) || [],
            })),
        })
    }
    catch(err){
        next(err)
    }
}

//GET id
export async function getEnrollment(req, res, next) {
    try{
        const id = req.params.id
        if (!isId(id)) return res.status(400).json({error: "Invalid enrollment id"})
 
        const enrollment = await Enrollment.findById(id)
            .populate({ path: "student",     select: "first_name middle_name last_name" })
            .populate({ path: "approved_by", select: "first_name middle_name last_name" })
            .populate({ path: "program",     select: "name major" })
            .populate({ path: "semester",    select: "semester_term academic_year" })
            .populate({ path: "block",       select: "section_name" })
        if (!enrollment) return res.status(404).json({error: "Enrollment not found"})
 
        // The courses this enrollment actually holds seats in
        const courses = await CourseEnrollment.find({ enrollment: id })
            .select("course source")
            .populate({ path: "course", select: "code name units" })
 
        res.status(200).json({ ...enrollment.toObject(), courses })
    }
    catch(err){
        next(err)
    }
}

//PUT
export async function updateEnrollment(req, res, next) {
    try{
        const id = req.params.id
        if (!isId(id)) return res.status(400).json({error: "Invalid enrollment id"})
 
        const enrollment = await Enrollment.findById(id)
        if (!enrollment) return res.status(404).json({error: "Enrollment not found"})
 
        const block = await Block.findById(enrollment.block)
        const changes = {}
 
        if (req.body.standing_year !== undefined) {
            const yr = Number(req.body.standing_year)
            if (!Number.isInteger(yr) || yr < 1 || yr > 4) {
                return res.status(400).json({error: "standing_year must be between 1 and 4"})
            }
            const blockYear = block?.year_level || getBlockYearLevel(block?.section_name)
            if (blockYear && blockYear !== yr) {
                return res.status(400).json({
                    error: `Cannot change standing year to Year ${yr} for an enrollment in Year ${blockYear} section (${block?.section_name})`
                })
            }
            changes.standing_year = yr
        }
 
        if (req.body.approved_by !== undefined) {
            if (!isId(req.body.approved_by)) {
                return res.status(400).json({error: "Invalid employee id"})
            }
            if (!await Employee.exists({ _id: req.body.approved_by })) {
                return res.status(400).json({error: "Approving employee does not exist"})
            }
            changes.approved_by = req.body.approved_by
        }
 
        if (req.body.program !== undefined) {
            if (!isId(req.body.program)) {
                return res.status(400).json({error: "Invalid program id"})
            }
            if (!await Program.exists({ _id: req.body.program })) {
                return res.status(400).json({error: "Program does not exist"})
            }
            // An unchanged program is allowed, so older mismatched enrollments stay editable
            const programChanged = String(enrollment.program) !== String(req.body.program)
            if (programChanged && block?.program && String(block.program) !== String(req.body.program)) {
                return res.status(400).json({
                    error: `Section ${block.section_name} belongs to a different program. Remove this enrollment and enroll the student in a section of the new program.`
                })
            }
            changes.program = req.body.program
        }
 
        if (Object.keys(changes).length === 0) {
            return res.status(400).json({error: "No valid fields to update"})
        }
 
        enrollment.set(changes)
        const saved = await enrollment.save()
        res.status(200).json(saved)
    }
    catch(err){
        next(err)
    }
}

//DELETE
export async function deleteEnrollment(req, res, next) {
    const session = await mongoose.startSession()
    try{
        const id = req.params.id
        if (!isId(id)) return res.status(400).json({error: "Invalid enrollment id"})
 
        const enrollment = await Enrollment.findById(id)
        if (!enrollment) return res.status(404).json({error: "Enrollment not found"})
 
        let released = 0
        await session.withTransaction(async () => {
            const records = await CourseEnrollment.find({ enrollment: id }).session(session)
 
            for (const record of records) {
                await Semester.updateOne(
                    { _id: record.semester, "offerings.course": record.course },
                    { $inc: { "offerings.$.enrolled": -1 } },
                    { session }
                )
            }
 
            await CourseEnrollment.deleteMany({ enrollment: id }, { session })
            await Enrollment.deleteOne({ _id: id }, { session })
            await Block.updateOne(
                { _id: enrollment.block },
                { $pull: { students: enrollment.student } },
                { session }
            )
            released = records.length
        })
 
        res.status(200).json({ message: "Enrollment deleted", _id: id, seats_released: released })
    }
    catch(err){
        if (err.code === 11000) {
            return res.status(409).json({error: "This student is already enrolled for this semester"})
        }
        next(err)
    }
    finally{
        await session.endSession()
    }
}
