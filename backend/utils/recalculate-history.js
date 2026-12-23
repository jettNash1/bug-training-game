const TIMEOUT_OUTCOME = 'You ran out of time. This question is marked as incorrect.';

function getCorrectOption(scenario) {
    const options = Array.isArray(scenario?.options) ? scenario.options : [];
    if (!options.length) {
        return null;
    }

    return options.reduce((best, option) =>
        (Number(option?.experience) > Number(best?.experience) ? option : best)
    , options[0]);
}

function isSameOption(selectedAnswer, correctOption) {
    if (!selectedAnswer || !correctOption) {
        return false;
    }

    if (
        selectedAnswer.originalIndex != null
        && correctOption.originalIndex != null
        && Number(selectedAnswer.originalIndex) === Number(correctOption.originalIndex)
    ) {
        return true;
    }

    const selectedText = String(selectedAnswer.text || '').trim();
    const correctText = String(correctOption.text || '').trim();
    return Boolean(selectedText && correctText && selectedText === correctText);
}

function isTimedOut(item) {
    return item?.timedOut === true || item?.selectedAnswer?.isTimeout === true;
}

function recalculateHistoryItem(item) {
    if (!item || typeof item !== 'object') {
        return { item, changed: false };
    }

    const timedOut = isTimedOut(item);
    const selectedAnswer = item.selectedAnswer && typeof item.selectedAnswer === 'object'
        ? { ...item.selectedAnswer }
        : { text: item.selectedOption || '', outcome: item.outcome || '', experience: item.experience || 0 };
    const correctOption = getCorrectOption(item.scenario);
    const isCorrect = !timedOut && (
        correctOption
            ? isSameOption(selectedAnswer, correctOption)
            : item.isCorrect === true || selectedAnswer.isCorrect === true
    );
    const outcome = timedOut
        ? TIMEOUT_OUTCOME
        : (selectedAnswer.outcome || item.outcome || '');

    const nextItem = {
        ...item,
        selectedAnswer: {
            ...selectedAnswer,
            isCorrect,
            isTimeout: timedOut,
            outcome
        },
        outcome,
        isCorrect,
        timedOut
    };

    const changed = item.isCorrect !== isCorrect
        || item.timedOut !== timedOut
        || item.selectedAnswer?.isCorrect !== isCorrect
        || item.selectedAnswer?.isTimeout !== timedOut
        || (timedOut && (item.outcome !== TIMEOUT_OUTCOME || item.selectedAnswer?.outcome !== TIMEOUT_OUTCOME));

    return { item: nextItem, changed };
}

function calculateScoreFromHistory(questionHistory) {
    if (!Array.isArray(questionHistory) || questionHistory.length === 0) {
        return 0;
    }

    const correct = questionHistory.filter((item) => item?.isCorrect === true && item?.timedOut !== true).length;
    return Math.round((correct / questionHistory.length) * 100);
}

function recalculateQuestionHistory(questionHistory) {
    if (!Array.isArray(questionHistory)) {
        return { questionHistory: [], changed: false, score: 0 };
    }

    let changed = false;
    const nextHistory = questionHistory.map((item) => {
        const result = recalculateHistoryItem(item);
        if (result.changed) {
            changed = true;
        }
        return result.item;
    });

    return {
        questionHistory: nextHistory,
        changed,
        score: calculateScoreFromHistory(nextHistory)
    };
}

function getProgressEntries(quizProgress) {
    if (!quizProgress) {
        return [];
    }
    if (typeof quizProgress.entries === 'function') {
        return Array.from(quizProgress.entries());
    }
    return Object.entries(quizProgress);
}

function recalculateUserRecord(user) {
    let changed = false;
    const progressUpdates = [];

    for (const [quizName, progress] of getProgressEntries(user.quizProgress)) {
        if (!progress || !Array.isArray(progress.questionHistory)) {
            continue;
        }

        const result = recalculateQuestionHistory(progress.questionHistory);
        const nextScore = result.score;
        const scoreChanged = typeof progress.scorePercentage === 'number' && progress.scorePercentage !== nextScore;
        if (!result.changed && !scoreChanged) {
            continue;
        }

        changed = true;
        progressUpdates.push({
            quizName,
            progress: {
                ...progress,
                questionHistory: result.questionHistory,
                scorePercentage: nextScore
            }
        });
    }

    const nextResults = Array.isArray(user.quizResults)
        ? user.quizResults.map((result) => {
            const matchingProgress = progressUpdates.find((entry) =>
                String(entry.quizName).toLowerCase() === String(result.quizName || '').toLowerCase()
            );
            if (!matchingProgress) {
                return result;
            }

            const nextScore = matchingProgress.progress.scorePercentage;
            if (result.score === nextScore && result.scorePercentage === nextScore) {
                return result;
            }

            changed = true;
            return {
                ...result,
                score: nextScore,
                scorePercentage: nextScore
            };
        })
        : user.quizResults;

    return {
        changed,
        progressUpdates,
        quizResults: nextResults
    };
}

module.exports = {
    TIMEOUT_OUTCOME,
    calculateScoreFromHistory,
    recalculateHistoryItem,
    recalculateQuestionHistory,
    recalculateUserRecord
};
