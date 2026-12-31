// One-time repair for data saved before section rosters were kept in sync.
//
//   node --env-file=.env scripts/repair-data.js          only reports what is wrong
//   node --env-file=.env scripts/repair-data.js --apply  also rewrites section rosters
//
// Rosters are rebuilt from the enrollments, which are the source of truth. Courses with
// invalid units and enrollments in another program's section are only listed, because a
// person has to decide the right value. Stop the app before using --apply.
import { connectToMongoDB, disconnectFromMongoDB } from "../DB.js";
import Block from "../models/block_model.js";
import Course from "../models/course_model.js";
import Enrollment from "../models/enrollment_model.js";

const apply = process.argv.includes("--apply");

if (!(await connectToMongoDB())) throw new Error("Could not connect to MongoDB");

try {
  let outdated = 0;
  for (const block of await Block.find().sort({ section_name: 1 })) {
    const enrolled = await Enrollment.distinct("student", { block: block._id });
    const missing = enrolled.filter((id) => !block.students.includes(id));
    const extra = block.students.filter((id) => !enrolled.includes(id));

    if (missing.length || extra.length) {
      outdated += 1;
      console.log(`${block.section_name} (${block._id}): add [${missing}], remove [${extra}]`);
      if (apply) await Block.updateOne({ _id: block._id }, { $set: { students: enrolled } });
    }

    if (block.program) {
      const mismatched = await Enrollment.distinct("student", {
        block: block._id,
        program: { $ne: block.program },
      });
      if (mismatched.length) {
        console.log(`CHECK BY HAND: ${block.section_name} (${block._id}) has students enrolled under another program: ${mismatched}`);
      }
    }
  }

  for (const course of await Course.find({ units: { $lt: 1 } })) {
    console.log(`CHECK BY HAND: course ${course.code} has ${course.units} units`);
  }

  console.log(`${outdated} section roster(s) ${apply ? "repaired" : "need repair"}.`);
  if (outdated && !apply) console.log("Nothing was changed. Run again with --apply to repair them.");
} finally {
  await disconnectFromMongoDB();
}
