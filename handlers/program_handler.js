import Program from "../models/program_model.js";
import Enrollment from "../models/enrollment_model.js";
import Course from "../models/course_model.js";
import { isId } from "../utils/validate.js";
import { parsePage } from "../utils/pagination.js";

// Check a program's course list. Returns an error message, or null when it is valid.
async function checkCourses(courses) {
    if (!Array.isArray(courses)) return "courses must be an array"

    const ids = courses.map(entry => String(entry?.course))
    if (ids.some(courseId => !isId(courseId))) return "Each course entry needs a valid course id"
    if (new Set(ids).size !== ids.length) return "A course can only appear once in a program"
    if (await Course.countDocuments({ _id: { $in: ids } }) !== ids.length) return "One or more courses do not exist"
    return null
}

export async function createProgram(req, res, next) {
    try{
        const error = await checkCourses(req.body.courses ?? [])
        if (error) return res.status(400).json({error})

        const newProgram = new Program({
            name:   req.body.name,
            major:  req.body.major,
            courses: req.body.courses
        })
        const saved = await newProgram.save()
        res.status(201).json(saved)
    }
    catch(err){
        next(err)
    }
}

//GET
export async function getPrograms(req, res, next) {
    try{
        const filter = {}
        if (req.query.name){
            const safe = String(req.query.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            filter.name = new RegExp("^" + safe, "i")
        }

        const { page, limit } = parsePage(req.query)

        const [programs, total] = await Promise.all([
            Program.find(filter)
                .populate({ path: "courses.course", select: "code name units" })
                .sort({name: 1, _id: 1})
                .skip((page - 1) * limit)
                .limit(limit),
            Program.countDocuments(filter)
        ])
        res.status(200).json({page, limit, total, programs})
    }
    catch(err){
        next(err)
    }
}

//GET id
export async function getProgram(req, res, next) {
    try{
        const id = req.params.id
        if (!isId(id)) {
            return res.status(400).json({error: "Invalid program id"})
        }

        const program = await Program.findById(id)
            .populate({ path: "courses.course", select: "code name units" })
        if (!program) return res.status(404).json({error: "Program not found"})

        res.status(200).json(program)
    }
    catch(err){
        next(err)
    }
}

//PUT
export async function updateProgram(req, res, next) {
    try{
        const id = req.params.id
        if (!isId(id)) {
            return res.status(400).json({error: "Invalid program id"})
        }

        const program = await Program.findById(id)
        if (!program) return res.status(404).json({error: "Program not found"})

        // Allow-list: only these fields can change
        const changes = {}
        for (const field of ["name", "major"]) {
            if (req.body[field] !== undefined) changes[field] = req.body[field]
        }

        if (req.body.courses !== undefined) {
            const error = await checkCourses(req.body.courses)
            if (error) return res.status(400).json({error})

            changes.courses = req.body.courses.map(entry => ({
                course:     entry.course,
                year_level: entry.year_level
            }))
        }

        if (Object.keys(changes).length === 0) {
            return res.status(400).json({error: "No valid fields to update"})
        }

        program.set(changes)
        const saved = await program.save()
        res.status(200).json(saved)
    }
    catch(err){
        next(err)
    }
}

//DELETE
export async function deleteProgram(req, res, next) {
    try{
        const id = req.params.id
        if (!isId(id)){
            return res.status(400).json({error: "Invalid Program id"})
        }

        const program = await Program.findById(id)
        if (!program) return res.status(404).json({error: "Program not found"})

        if (await Enrollment.exists({ program: id })) {
            return res.status(409).json({error: "Cannot delete: students enrolled in this program"})
        }
        
        await Program.findByIdAndDelete(id)
        res.status(200).json({message: "Program deleted", _id: id})
    }
    catch(err){
        next(err)
    }
}