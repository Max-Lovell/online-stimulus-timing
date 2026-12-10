// TODO: consider generalising to use requestVideoFrameCallback for videos too?
// TODO: Allow to be chained to another trial - atm would leave a 2 frame blank between them
// TODO: composited/non-composited WAAPI, OffscreenCanvas in a worker
/**
 * @typedef {Object} FrameInfo
 * @property {number} frameNumber - 0 = show() called, not yet on screen
 * @property {number} timestamp - this frame's rAF timestamp
 * @property {number} elapsed - ms since frame 0
 * @property {boolean} hide - true in the frame where hide() is about to run
 */

/**
 * @typedef {Object} RAFLoopResult
 * @property {'duration'|'ended'|'cancelled'|'error'} reason
 * @property {number|null} earliestOnset - first frame timestamp after show() (model)
 * @property {number|null} endTime - first frame timestamp after hide() (model). null when the offset frame wasn't timestamped (cancel, error), or end() before the first frame
 * @property {number|null} recordedDuration - recorded duration of display calculated as endTime - earliestOnset (model). null when endTime is null.
 * @property {number} framesDrawn - frames the loop committed to showing
 * @property {number[]} timestamps - raw rAF timestamps: [show frame, tick frames..., offset frame]
 * @property {number[]} callbackStartTimes - performance.now() at the start of each callback, same index as timestamps. Excludes rendering
 * @property {number[]} callbackEndTimes - performance.now() at the end of each callback, same index as timestamps. Excludes rendering
 * @property {number[]} postRenderTimes - performance.now() at the end of each render cycle through a MessageChannel, same index as timestamps. Main-thread cost of frame, doesn't say if made deadline. may be shorter after cancel()
 * @property {boolean} hidden - the hide frame was drawn. hidden && endTime === null: hide() ran but its offset frame wasn't timestamped
 * @property {string|null} error
 */

/**
 * Shows a stimulus for a duration, timed to the display's frames with requestAnimationFrame.
 * Options are checked before anything is shown; unknown option names throw.
 *
 * @param {Object} options
 * @param {number} options.duration - ms, > 0. Infinity = until end() or cancel().
 * @param {function(): void} [options.show] - called in the first frame callback. Can use onFrame instead.
 * @param {function(FrameInfo): void} [options.onFrame] - called in every frame callback except the offset frame.
 * @param {function(): void} [options.hide] - called in the hide frame callback. Can use onFrame instead.
 * @param {function(RAFLoopResult): void} [options.onFinish] - called after 'duration', 'ended' or 'error'. Not called after cancel(), which returns the result instead.
 * @param {number|Array.<number>|function(number): number} [options.frameIntervalEstimate] - ms, array of frame intervals, or a function given the latest frame interval that returns ms.
 *     Recommended. Without it, the lower median of this trial's intervals is used.
 *     measure the estimate on the participant's machine, e.g. the median of rAF intervals in a short pre-block, and never hard-code 1000/60.
 * @param {'nearest'|'up'|'down'} [options.rounding='nearest'] - 'up' = never shorter, 'down' = never longer, both within tolerance, and at least 1 frame.
 *     With steady frames of interval F, frames shown = ceil(duration / F - 0.5) for 'nearest'.
 * @param {number} [options.tolerance=1] - ms. How far short ('up') or over ('down') of duration is accepted. Ignored for 'nearest'.
 *     Keep it well under half a frame (8.3 ms at 60 Hz).
 * @returns {{cancel: function(): RAFLoopResult, end: function(): void}}
 *     cancel(): stop now and take over; returns the result.
 *     end(): hide on the next frame, then finish as normal with reason 'ended', or 'duration' if duration was reached.
 *     call cancel()/end() from onFrame or outside the loop, not from inside show()/hide()
 * @throws {TypeError} if an option is unknown or invalid.
 */

function rAFLoop(options = {}) {

    // INPUT VALIDATION ----- throws to caller
    // ARGS
    const knownOptions = ['duration', 'show', 'onFrame', 'hide', 'onFinish', 'frameIntervalEstimate', 'rounding', 'tolerance']
    if(typeof options !== 'object' || options === null) throw TypeError('rAFLoop takes one options object, e.g. rAFLoop({duration: 50, show, hide})')
    const unknown = Object.keys(options).filter(key => !knownOptions.includes(key))
    if(unknown.length) throw TypeError(`rAFLoop: unknown option ${unknown.join(', ')}. Options are: ${knownOptions.join(', ')}`)
    let {
        duration, // number, ms. use end() to end trial if using Infinity.
        show, // function, optional - can use onFrame instead
        onFrame, // function, optional - can use show() and hide() instead. receives {frameNumber, timestamp, elapsed, hide}.
        hide, // function, optional - can use onFrame instead
        onFinish, // function, optional, can just use show() and hide(). receives `result = getResult()`. not called after cancel()
        frameIntervalEstimate, // this is either a number or array of previous frame intervals, or a function which receives the previous inter-frame-interval
        rounding = 'nearest', // 'nearest' (recommended, default) 'up' never shorter, 'down' never longer, both within tolerance.
        tolerance = 1 // ms: how far short ('up') or over ('down', negated in this case) of duration is accepted. Ignored (0) for 'nearest'.
    } = options

    // Defaults on null or undefined
    rounding = rounding === null || rounding === undefined ? 'nearest' : rounding
    tolerance = tolerance === null || tolerance === undefined ? 1 : tolerance

    // TYPES
    const isOptionalFunction = f => f === undefined || f === null || typeof f === 'function'
    const isPositiveNumber = x => typeof x === 'number' && x > 0 // x > 0 rejects NaN
    const isFinitePositiveNumber = x => Number.isFinite(x) && x > 0
    const isFinitePositiveNumberArray = x => Array.isArray(x) && x.every(isFinitePositiveNumber) && x.length > 0
    // TODO: default duration to Infinity? if(duration === undefined) duration = Infinity
    if(!isPositiveNumber(duration)) throw TypeError('duration must be a positive number or Infinity')
    if(!(
        isOptionalFunction(frameIntervalEstimate) ||
        isFinitePositiveNumber(frameIntervalEstimate) ||
        isFinitePositiveNumberArray(frameIntervalEstimate)
    )) throw TypeError('frameIntervalEstimate must be a positive number, array of positive numbers, or a function')
    for(const [name, f] of Object.entries({show, onFrame, hide, onFinish})) {
        if(!isOptionalFunction(f)) throw TypeError(`${name} must be a function`)
    }
    if(!['down','nearest','up'].includes(rounding)) throw TypeError("rounding must be one of: 'nearest' (recommended default), 'down', or 'up'")
    if(!(Number.isFinite(tolerance) && tolerance >= 0)) throw TypeError('tolerance must be a number ≥ 0 (ms)')

    // GLOBALS -----
    let finished = false, frameNumber = 0, animationId = null, result = null,
        cancelled = false, hidden= false, endRequested = false,
        endReason = null, offsetTimestamp = null
    const timestamps = [], frameIntervals = [], callbackStartTimes = [], callbackEndTimes = [], postRenderTimes = []
    // calculated defaults
    const stopFramesAhead = rounding === 'down' ? 2 : rounding === 'up' ? 1 : 1.5;
    const toleranceOffset = rounding === 'down' ? -tolerance : rounding === 'up' ? tolerance : 0;


    // INTERVALS -----
    // Median is a fallback function if one isn't provided.
    function addInterval(interval) {
        const index = frameIntervals.findIndex((ifi) => ifi>interval)
        index === -1 ? frameIntervals.push(interval) : frameIntervals.splice(index, 0, interval) // -1 on splice adds as second to last
    }

    // initialise frame intervals array if array is passed in
    if(isFinitePositiveNumberArray(frameIntervalEstimate)){
        frameIntervalEstimate.forEach(addInterval)
    }

    function median(interval){
        // insert into array
        addInterval(interval)
         // Pick lower of two values in an even length array median, as missed frames only extend times
        return frameIntervals[Math.floor((frameIntervals.length-1)/2)];
    }

    function getFrameInterval(interval){
        if(typeof frameIntervalEstimate === 'function') return frameIntervalEstimate(interval)
        else if(typeof frameIntervalEstimate === 'number') return frameIntervalEstimate
        // else return median
        return median(interval);
    }

    // Post-render message timer

    // MessageChannel is for talking to iFrames, but like React, we use it here to run a task ASAP after rendering.
        // returns when the main thread finished the frame and hands over to the browser's compositor
        // Not necessarily paint time: frame might not make deadline, and rasterising/compositing are on other threads/GPU
        // Still runs before raster, compositing, GPU, swap at a vsync, scanout reaching photodiode's position, panel's response.
        // upper bound - tasks queued earlier (input events, timers) run first.
    // Alternatives: requestIdleCallback might not run. setTimeout(0) - browsers can intentionally delay timers
        // Microtasks (queueMicrotask, Promise.then) run before style/layout/paint, so same as callbackEndTimes.
    const channel = new MessageChannel()

    function closePort() {
        channel.port1.onmessage = null
        channel.port1.close()
    }

    function onMessage(e) {
        const data = e.data
        if (data === 'finish') {              // posted by finish(); every frame's value is already in
            closePort()
            if (onFinish && !cancelled) onFinish(result)
            return
        }
        // Note avoided e.timeStamp incase browser implementations vary - this keeps same as other arrays
        postRenderTimes[data] = performance.now()
    }

    channel.port1.onmessage = onMessage // setting onmessage starts the port


    // END -----
    function stop(){
        if(finished) return
        finished = true;
        if(animationId) cancelAnimationFrame(animationId)
        animationId = null;
    }

    function getResult(reason, error=null){ // idempotent - safe to call any time, returns result of first call
        if(!result) {
            result = {
                earliestOnset: timestamps[1] ?? null,
                endTime: offsetTimestamp, // null when the offset frame wasn't timestamped (cancel, error, or end() before the first frame)
                recordedDuration: offsetTimestamp !== null ? offsetTimestamp-timestamps[1] : null,
                framesDrawn: frameNumber,
                timestamps,
                callbackStartTimes,
                callbackEndTimes, // Doesn't include rendering, just a performance.now() call at the end of the callback.
                postRenderTimes,
                reason, // 'duration' | 'ended' | 'cancelled' | 'error'
                hidden, // if the hide frame was drawn
                error
            }
        }
        return result;
    }

    function finish(reason, error=null){
        if(finished) return
        stop()
        getResult(reason, error)
        // via the port, not setTimeout, so it runs after every frame's postRenderTime
        channel.port2.postMessage('finish')
    }


    // ANIMATION FRAMES -----
    // Frame wrapper - every rAF callback goes through here - cleans up repeated try/catch's and guards
    function frame(step){
        return timestamp => {
            if(finished) return

            // Timestamps
            callbackStartTimes.push(performance.now())
            timestamps.push(timestamp)
            channel.port2.postMessage(timestamps.length - 1)
            try { // try/catch incase user callbacks error
                step(timestamp)
            } catch(error) { // log, finish, pass result back
                console.error(error)
                finish('error', String(error)) // the stimulus is left as it is - the caller decides, via onFinish
            } finally {
                // Note slightly confusing order of events - onFinish runs later, from the port's 'finish' message, after this frame's rendering
                callbackEndTimes.push(performance.now())
            }
        }
    }

    // Separate start animation call as interFrameInterval and earliestOnset can't be derived until next frame
    const startAnimation = frame(timestamp => {
        if(show) show()
        if(finished) return
        if(onFrame) onFrame({frameNumber, timestamp, elapsed: 0, hide: false})
        if(finished) return // cancel() was called inside onFrame
        frameNumber++ // frameNumber 0 = 'show called, not yet on screen'
        animationId = requestAnimationFrame(tick)
    })

    // After first call, decide to keep running or hide stim based on timestamp.
    const tick = frame(timestamp => {
        const predictedFrameInterval = getFrameInterval(timestamp - timestamps[timestamps.length - 2])
        if(!(isPositiveNumber(predictedFrameInterval) && Number.isFinite(predictedFrameInterval))) throw Error(`Frame Interval Estimation failed on value: ${predictedFrameInterval} - is it a positive number? clock may be coarsened by browser.`)

        //Show for another frame if waiting lands closer to duration (with stopFramesAhead = 1.5),
        const timeOnScreen = timestamp - timestamps[1] // frame 1 = earliest onset (model)
        // So: frames shown = ceil(duration / IFI − (stopFramesAhead − 1)), although tolerance affects rounding if provided.
        const durationReached = !(timeOnScreen + predictedFrameInterval * stopFramesAhead + toleranceOffset < duration)
        const keepShowing = !durationReached && !endRequested

        // elapsed counts from frame 0 so it advances every frame, although draw on screen was at frame 1
        //  if steady framerate, elapsed is on-screen time for current draw, despite 'timestamp' referring to a past moment
        if(onFrame) onFrame({frameNumber, timestamp, elapsed: timestamp - timestamps[0], hide: !keepShowing})
        if(finished) return // cancel() was called inside onFrame

        if(keepShowing) {
            frameNumber++ // committed to showing another frame. The hide frame is not a stimulus frame
            animationId = requestAnimationFrame(tick)
        } else { // hide stim and record next callback time
            endReason = durationReached ? 'duration' : 'ended'
            if(hide) hide()
            if(finished) return
            hidden = true
            animationId = requestAnimationFrame(endAnimation) // the hide is on screen when this fires (model)
        }
    })

    const endAnimation = frame(timestamp => {
        offsetTimestamp = timestamp
        finish(endReason)
    })


    // MANUAL END FUNCTIONS -----
    // Stop now and hand control to the caller. hide() and onFinish() not called, endTime is null
    // hidden exists to report if hide() has already run for this caller.
    // Note: when cancelling from inside onFrame, read the result after the callback returns.
    function cancel() {
        cancelled = true
        stop()
        closePort() // late values won't change a result the caller already holds
        return getResult('cancelled')
    }

    // End early through the normal path: hide() runs in the next frame callback and the offset frame is timestamped
    function end(){ // Useful for ending next frame after a button press
        if(finished) return
        if(timestamps.length === 0) finish('ended') // first frame hasn't run: nothing shown, nothing to hide
        else endRequested = true // picked up by the next tick. If hide() has already run, the trial is ending anyway
    }

    // START ANIMATING -----
    animationId = requestAnimationFrame(startAnimation)
    // return manual ending functions
    return {cancel, end};
}
