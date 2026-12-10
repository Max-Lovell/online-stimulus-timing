function shuffle(array) { // https://stackoverflow.com/a/12646864
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
}

function generateTrialDurations(interval=1000/60, nTrials=100){
    // TODO: remove interval assumption with test eventually
    // TODO: consider adding artificial jitter?
    const testFrameNumbers = [1,2,3,4,5,6,12,15,30]

    for(let i = 0; i < testFrameNumbers.length; i+=interval){
        for(let j = 0; j < nTrials; j++){
            durations.push(testFrameNumbers*i);
        }
    }

    shuffle(durations);

    return durations;
}

