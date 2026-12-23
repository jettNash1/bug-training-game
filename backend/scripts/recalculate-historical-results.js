require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const mongoose = require('mongoose');
const User = require('../models/user.model');
const { recalculateUserRecord } = require('../utils/recalculate-history');

const SHOULD_APPLY = process.argv.includes('--apply');

async function recalculateHistoricalResults() {
    if (!process.env.MONGODB_URI) {
        throw new Error('MONGODB_URI is not set');
    }

    await mongoose.connect(process.env.MONGODB_URI);

    const users = await User.find({});
    let usersChanged = 0;
    let quizzesChanged = 0;

    for (const user of users) {
        const result = recalculateUserRecord(user);
        if (!result.changed) {
            continue;
        }

        usersChanged += 1;
        quizzesChanged += result.progressUpdates.length;

        console.log(`[recalculate] ${user.username}: ${result.progressUpdates.length} quiz histories need updating`);

        if (!SHOULD_APPLY) {
            continue;
        }

        for (const update of result.progressUpdates) {
            if (user.quizProgress && typeof user.quizProgress.set === 'function') {
                user.quizProgress.set(update.quizName, update.progress);
            } else {
                user.quizProgress[update.quizName] = update.progress;
            }
        }

        user.quizResults = result.quizResults;
        user.markModified('quizProgress');
        user.markModified('quizResults');
        await user.save();
    }

    console.log(`[recalculate] ${SHOULD_APPLY ? 'Updated' : 'Would update'} ${usersChanged} users and ${quizzesChanged} quiz histories`);
    await mongoose.disconnect();
}

recalculateHistoricalResults().catch(async (error) => {
    console.error('[recalculate] Failed:', error.message);
    try {
        await mongoose.disconnect();
    } catch (disconnectError) {
        console.error('[recalculate] Failed to disconnect:', disconnectError.message);
    }
    process.exit(1);
});
