const {
    recalculateHistoryItem,
    recalculateQuestionHistory,
    recalculateUserRecord
} = require('./recalculate-history');

function buildItem({ selectedText, isCorrect, timedOut = false, outcome = 'Perfect!' }) {
    return {
        scenario: {
            options: [
                { text: 'Wrong answer', experience: 0 },
                { text: 'Right answer', experience: 10 }
            ]
        },
        selectedAnswer: {
            text: selectedText,
            outcome,
            isCorrect,
            isTimeout: timedOut
        },
        isCorrect,
        timedOut,
        outcome
    };
}

describe('recalculateHistoryItem', () => {
    test('marks a stored incorrect flag as correct when the selected answer matches the best option', () => {
        const inputItem = buildItem({ selectedText: 'Right answer', isCorrect: false });
        const actualResult = recalculateHistoryItem(inputItem);

        expect(actualResult.changed).toBe(true);
        expect(actualResult.item.isCorrect).toBe(true);
        expect(actualResult.item.selectedAnswer.isCorrect).toBe(true);
    });

    test('keeps a timeout incorrect and writes the timeout comment', () => {
        const inputItem = buildItem({
            selectedText: 'Right answer',
            isCorrect: false,
            timedOut: true,
            outcome: 'Perfect!'
        });
        const actualResult = recalculateHistoryItem(inputItem);

        expect(actualResult.item.isCorrect).toBe(false);
        expect(actualResult.item.timedOut).toBe(true);
        expect(actualResult.item.outcome).toBe('You ran out of time. This question is marked as incorrect.');
    });
});

describe('recalculateQuestionHistory', () => {
    test('recalculates the score from the updated correctness flags', () => {
        const inputHistory = [
            buildItem({ selectedText: 'Right answer', isCorrect: false }),
            buildItem({ selectedText: 'Wrong answer', isCorrect: false, outcome: 'Incorrect' })
        ];
        const actualResult = recalculateQuestionHistory(inputHistory);

        expect(actualResult.score).toBe(50);
        expect(actualResult.changed).toBe(true);
    });
});

describe('recalculateUserRecord', () => {
    test('updates matching quiz results when a stored history score changes', () => {
        const inputUser = {
            quizProgress: {
                communication: {
                    questionHistory: [
                        buildItem({ selectedText: 'Right answer', isCorrect: false })
                    ],
                    scorePercentage: 0
                }
            },
            quizResults: [
                { quizName: 'communication', score: 0, scorePercentage: 0 }
            ]
        };
        const actualResult = recalculateUserRecord(inputUser);

        expect(actualResult.changed).toBe(true);
        expect(actualResult.progressUpdates[0].progress.scorePercentage).toBe(100);
        expect(actualResult.quizResults[0].scorePercentage).toBe(100);
    });
});
