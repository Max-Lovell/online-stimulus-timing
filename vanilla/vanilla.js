const timers = {
    'rAF': {
        name: 'rAF',
        // duration, show, onFrame, hide, onFinish, frameIntervalEstimate, rounding, tolerance
        run: (show, hide, duration) => new Promise(resolve => rAFLoop({show, hide, duration, onFinish: (data) => resolve(data)}))
    },
    'setTimeout': {
        name: 'setTimeout',
        run: (show, hide, duration) => new Promise(resolve => {
            const startTime = performance.now()
            show()
            function onFinish() {
                hide()
                const endTime = performance.now()
                resolve({startTime, endTime, recordedDuration: endTime-startTime})
            }
            setTimeout(onFinish, duration)
        })
    }
}

// SCHEDULER
function wait(ms) {
    return new Promise(function executor(resolve, reject) {
        setTimeout(resolve, ms);
    });
}

async function runTimingMethods(){
    // TODO: randomise order, add more trials.
    const timingData = []
    let trialNumber = 0

    for (const timer of Object.values(timers)) { //https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/values#description
        console.log(timer.name)
        trialNumber++
        const method = displayMethods.visibility
        resetCanvas(method.name)
        method.hide()
        drawStimRect()
        await wait(200);
        const requestedDuration = 2000
        const trialData = await timer.run(method.show, method.hide, requestedDuration)
        timingData.push({timer: timer.name, displayMethod: method.name, trialNumber, requestedDuration, data: trialData})
    }
    console.log(timingData)
}

async function runDisplayMethods(){
    const waitTime = 500
    for (const method of Object.values(displayMethods)) { //https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/values#description
        if(!(method.type && method.show && method.hide &&
            typeof method.show === 'function' && typeof method.hide === 'function')) {
            // TODO CSS.supports(property, value) and record which methods were skipped on that browser. Adding a property field to each entry makes this easy.
            throw Error('Incomplete method entry')
        }
        console.log(method.name)
        resetCanvas(method.name)
        method.hide() // hide under same show method to prep
        if(method.type !== 'canvas') drawStimRect() // draw stim if remains hidden consider a prepare() method on displayMethods instead
        // reset → prepare → gap → show → duration → hide → gap.
        await wait(waitTime); // consider a requestAnimationFrame draw to ensure hide has gone through
        method.show()
        await wait(waitTime);
        method.hide()
        await wait(waitTime);
    }
}

// RUN ----------
// runDisplayMethods().then(()=> {console.log('finished')}).catch((e)=>{console.error(e)})
// drawStimRect()
runTimingMethods().then(()=> {console.log('finished')}).catch((e)=>{console.error(e)})
